// Run after building a service: ONI_SERVICE_DIR=/transaction node http-routes.mjs
// Real Nest HTTP routing with mocked business services; no database or Kafka writes.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const directory = process.env.ONI_SERVICE_DIR;
assert.ok(directory, 'ONI_SERVICE_DIR must point to a built service');
const require = createRequire(path.join(directory, 'package.json'));
require('reflect-metadata');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { PATH_METADATA, METHOD_METADATA } = require('@nestjs/common/constants');
const load = (file) => import(pathToFileURL(path.join(directory, 'dist', file)).href);
const name = require('./package.json').name;
const prefix = `/api/${name}`;
const controllers = [];
const providers = [];
const checks = [];
const id = '518f7913-36b8-4c0a-c0f1-c742e251acdf';
const items = { items: [{ id, userId: id }], total: 1 };

if (name !== 'account') {
  const { AppController } = await load('app.controller.js');
  const { AppService } = await load('app.service.js');
  controllers.push(AppController);
  providers.push(AppService);
  checks.push(['get', name === 'auth' ? '' : '/health', 200, { service: name, status: 'ok' }]);
}
if (name === 'transaction') {
  const { TransactionController } = await load('module/transaction/transaction.controller.js');
  const { TransactionService } = await load('module/transaction/transaction.service.js');
  controllers.push(TransactionController);
  providers.push({ provide: TransactionService, useValue: {
    create: async () => ({ handledBy: 'createTransaction' }),
    getTransaction: async (value) => ({ id: value }),
    getTransactions: async () => items,
  } });
  checks.push(['get', '', 200, items], ['get', `/${id}`, 200, { id }],
    ['post', '', 201, { handledBy: 'createTransaction' }]);
} else if (name === 'auth') {
  const { AuthController } = await load('module/auth/auth.controller.js');
  const { AuthService } = await load('module/auth/auth.service.js');
  controllers.push(AuthController);
  providers.push({ provide: AuthService, useValue: {
    login: async () => ({ handledBy: 'login' }),
    refreshToken: async () => ({ handledBy: 'refreshToken' }),
  } });
  checks.push(['post', '/login', 201, { handledBy: 'login' }],
    ['post', '/refresh/token', 201, { handledBy: 'refreshToken' }]);
} else if (name === 'account') {
  const { UserController } = await load('module/user/user.controller.js');
  const { UserService } = await load('module/user/user.service.js');
  controllers.push(UserController);
  providers.push({ provide: UserService, useValue: {
    create: async () => ({ handledBy: 'createUser' }),
    changeBalance: async () => ({ handledBy: 'changeBalance' }),
    findAll: async () => items, verification: async () => true,
    findOne: (value) => ({ userId: value }),
    update: () => ({ handledBy: 'updateUser' }),
    remove: async () => ({ handledBy: 'deleteUser' }),
  } });
  checks.push(['post', '/user', 201, { handledBy: 'createUser' }],
    ['post', '/user/balance', 201, { handledBy: 'changeBalance' }],
    ['get', '/user', 200, items], ['get', '/user/verification', 200, true],
    ['get', `/user/${id}`, 200, { userId: id }],
    ['patch', `/user/${id}`, 200, { handledBy: 'updateUser' }],
    ['delete', `/user/${id}`, 200, { handledBy: 'deleteUser' }]);
} else {
  throw new Error(`Unknown service: ${name}`);
}

// Catch duplicate method/path declarations, including duplicates across controllers.
const routes = new Set();
for (const controller of controllers) {
  for (const key of Object.getOwnPropertyNames(controller.prototype)) {
    const handler = controller.prototype[key];
    const method = Reflect.getMetadata(METHOD_METADATA, handler);
    if (method === undefined) continue;
    const controllerPath = Reflect.getMetadata(PATH_METADATA, controller) || '';
    const handlerPath = Reflect.getMetadata(PATH_METADATA, handler) || '';
    const route = `${method} ${[controllerPath, handlerPath].join('/').replace(/\/+/g, '/').replace(/\/$/, '') || '/'}`;
    assert.ok(!routes.has(route), `Duplicate route: ${route}`);
    routes.add(route);
  }
}
const module = await Test.createTestingModule({ controllers, providers }).compile();
const app = module.createNestApplication();
app.setGlobalPrefix(prefix);
await app.init();
try {
  for (const [method, suffix, status, expected] of checks) {
    const response = await request(app.getHttpServer())[method](prefix + suffix).send({});
    assert.equal(response.status, status, `${method} ${prefix}${suffix}`);
    const actual = expected === true ? response.text : response.body;
    assert.deepEqual(actual, expected === true ? 'true' : expected, `${method} ${prefix}${suffix}`);
    assert.ok(!response.text.includes('Hello World!'));
  }
  console.log(`PASS ${name}: ${checks.length} HTTP routes, no duplicate routes or greeting responses`);
} finally {
  await app.close();
}
