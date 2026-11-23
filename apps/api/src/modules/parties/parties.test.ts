/**
 * Distributors and retailers against MySQL (milestone 3.5): registration,
 * approval, status and routes, documents, bank details, the scope rules
 * (USER_ROLES.md §2) and retailers (FR-RET-01..10).
 */
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetDb } from '../../../test/reset';
import { createApp } from '../../app';
import type { Env } from '../../config/env';
import { encryptField, fieldKey } from '../../core/crypto';
import { createDb, type Db } from '../../core/db';
import { memoryRateStore } from '../../core/rate-limit';
import type { Prisma } from '../../generated/prisma/client';
import { buildAuthDeps } from '../auth/deps';
import { noPrincipalCache } from '../auth/principal-cache';
import type { AuthDeps } from '../auth/routes';
import { startSession } from '../auth/sessions';
import { signPurpose } from '../auth/tokens';

const url = process.env.TEST_DATABASE_URL;
const KEY = Buffer.alloc(32, 3).toString('base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF');

describe.skipIf(!url)('distributors and retailers', () => {
  let db: Db;
  let app: ReturnType<typeof createApp>;
  let auth: AuthDeps;
  const filesDir = mkdtempSync(path.join(tmpdir(), 'dms-parties-'));
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

  async function sessionFor(
    data: Prisma.UserUncheckedCreateInput,
    role: string,
    routeIds: number[] = [],
  ) {
    const roleId = (await db.role.findUniqueOrThrow({ where: { code: role } })).id;
    const u = await db.user.create({
      data: {
        ...data,
        roles: { create: { roleId } },
        routeScopes: { create: routeIds.map((routeId) => ({ routeId })) },
      },
    });
    const s = await startSession(
      db,
      auth.keys,
      u,
      { deviceUid: `p-${u.id}`, platform: 'WEB' },
      { ip: null, userAgent: null, requestId: 't' },
      'test',
    );
    return s.accessToken;
  }

  beforeAll(async () => {
    db = createDb(url!, 3);
    const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
    const env = {
      NODE_ENV: 'test',
      CORS_ORIGINS: [],
      JWT_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
      JWT_KEY_ID: 't',
      FILES_DIR: filesDir,
      DATA_ENCRYPTION_KEY: KEY,
    } as unknown as Env;
    const logger = pino({ level: 'silent' });
    auth = await buildAuthDeps(
      env,
      db,
      logger,
      memoryRateStore(),
      { sendOtp: async () => {} },
      noPrincipalCache,
    );
    app = createApp({ env, logger, auth });
    await resetDb(db);
    await db.route.createMany({
      data: [
        { id: 1, code: 'AYD-01', nameEn: 'Ayodhya - 01' },
        { id: 2, code: 'LKO-01', nameEn: 'Lucknow - 01' },
        { id: 3, code: 'OLD-01', nameEn: 'Closed route', isActive: false },
      ],
    });
    const base = {
      ownerName: 'Owner',
      addressLine1: 'Main road',
      city: 'Ayodhya',
      district: 'Ayodhya',
      state: 'Uttar Pradesh',
      pincode: '224001',
      status: 'ACTIVE' as const,
    };
    await db.distributor.create({
      data: {
        ...base,
        id: 1,
        code: 'SD10001',
        firmName: 'Govind Kumar Traders',
        mobile: '+919800000601',
        pan: 'ABCDE1234F',
        primaryRouteId: 1,
        routes: { create: [{ routeId: 1 }] },
      },
    });
    await db.distributor.create({
      data: {
        ...base,
        id: 2,
        code: 'SD10002',
        firmName: 'Shiv Shakti Dairy',
        mobile: '+919800000602',
        primaryRouteId: 2,
        routes: { create: [{ routeId: 2 }] },
      },
    });
    const key = fieldKey(KEY);
    await db.distributorBankAccount.create({
      data: {
        distributorId: 1,
        accountHolder: 'Govind',
        accountNumberEnc: new Uint8Array(encryptField('123456789012', key)),
        accountKeyId: key.id,
        accountLast4: '9012',
        ifsc: 'SBIN0001234',
        isPrimary: true,
      },
    });
    tokens.admin = await sessionFor(
      { userType: 'STAFF', fullName: 'Admin', mobile: '+919800000610', email: 'admin@p.in' },
      'ADMIN',
    );
    tokens.super = await sessionFor(
      { userType: 'STAFF', fullName: 'Super', mobile: '+919800000611', email: 'super@p.in' },
      'SUPER_ADMIN',
    );
    tokens.opsLko = await sessionFor(
      { userType: 'STAFF', fullName: 'Ops Lucknow', mobile: '+919800000612', email: 'ops@p.in' },
      'OPS_STAFF',
      [2],
    );
    tokens.govind = await sessionFor(
      { userType: 'DISTRIBUTOR', distributorId: 1, fullName: 'Govind', mobile: '+919800000601' },
      'DISTRIBUTOR',
    );
    tokens.shiv = await sessionFor(
      { userType: 'DISTRIBUTOR', distributorId: 2, fullName: 'Shiv', mobile: '+919800000602' },
      'DISTRIBUTOR',
    );
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  const application = {
    firmName: 'Annapurna Milk Agency',
    ownerName: 'Meena Gupta',
    addressLine1: 'Station road',
    city: 'Faizabad',
    district: 'Ayodhya',
    state: 'Uttar Pradesh',
    pincode: '224001',
    acceptTerms: true,
  };
  let applicantId = 0;

  describe('registration', () => {
    it('lets a verified new mobile apply, starts a session, and tells the approvers', async () => {
      const registrationToken = await signPurpose(
        'register',
        { mobile: '+919800000699' },
        60_000,
        auth.keys,
      );
      const res = await request(app)
        .post('/api/v1/registrations')
        .send({ ...application, registrationToken });
      expect(res.status).toBe(201);
      expect(res.body.data.application).toMatchObject({
        status: 'PENDING_APPROVAL',
        firmName: 'Annapurna Milk Agency',
        documentsUploaded: 0,
      });
      // The web gets the refresh token in the cookie, not the body.
      expect(res.body.data.tokens.refreshToken).toBeUndefined();
      expect([res.headers['set-cookie']].flat().join(';')).toMatch(/dms_rt=/);
      expect(res.body.data.principal.permissions).toEqual(['profile.view']);
      applicantId = res.body.data.application.id;
      tokens.applicant = res.body.data.tokens.accessToken;
      const told = await db.notification.findMany({
        where: { type: 'registration.submitted', entityId: String(applicantId) },
      });
      expect(told.length).toBeGreaterThanOrEqual(2); // the Admin and the Super Admin
      const again = await request(app)
        .post('/api/v1/registrations')
        .send({ ...application, registrationToken });
      expect(again.status).toBe(409);
    });

    it('gives the phone its tokens in the body, and refuses a bad token', async () => {
      const registrationToken = await signPurpose(
        'register',
        { mobile: '+919800000698' },
        60_000,
        auth.keys,
      );
      const res = await request(app)
        .post('/api/v1/registrations')
        .send({
          ...application,
          firmName: 'Phone Agency',
          registrationToken,
          device: { deviceUid: 'phone-123456', platform: 'ANDROID' },
        });
      expect(res.body.data.tokens.refreshToken).toEqual(expect.any(String));
      const bad = await request(app)
        .post('/api/v1/registrations')
        .send({ ...application, registrationToken: 'nope' });
      expect(bad.status).toBe(401);
    });

    it('takes documents (checked by content, kept private) and replaces an earlier one of the same type', async () => {
      const upload = (file: Buffer, name: string, type = 'application/pdf') =>
        request(app)
          .post('/api/v1/registrations/me/documents')
          .set(as('applicant'))
          .field('documentTypeId', '1')
          .field('documentNumber', 'ABCDE1234F')
          .attach('file', file, { filename: name, contentType: type });
      const first = await upload(PDF, 'pan.pdf');
      expect(first.status).toBe(201);
      expect(first.body.data).toMatchObject({
        status: 'PENDING',
        documentNumberMasked: 'XXXXX234F',
        fileName: 'pan.pdf',
      });
      const fake = await upload(Buffer.from('just text'), 'fake.pdf');
      expect(fake.status).toBe(415);
      await upload(PDF, 'pan-new.pdf');
      const docs = await db.distributorDocument.findMany({
        where: { distributorId: applicantId },
        orderBy: { id: 'asc' },
      });
      expect(docs.map((d) => d.status)).toEqual(['SUPERSEDED', 'PENDING']);
      // Stored outside the public folder, and not served.
      expect(existsSync(path.join(filesDir, 'private', 'documents', String(applicantId)))).toBe(
        true,
      );
      expect(
        readdirSync(path.join(filesDir, 'private', 'documents', String(applicantId))),
      ).toHaveLength(2);
      const served = await request(app).get(`/api/v1/files/${docs[1]!.storageKey}`);
      expect(served.status).toBe(404);
      const mine = await request(app).get('/api/v1/registrations/me').set(as('applicant'));
      expect(mine.body.data).toMatchObject({ id: applicantId, documentsUploaded: 2 });
      // An applicant sees nothing else.
      expect((await request(app).get('/api/v1/retailers').set(as('applicant'))).status).toBe(403);
    });
  });

  describe('approval, status and routes', () => {
    it('approves with a code and a route, and tells the distributor', async () => {
      const bad = await request(app)
        .post(`/api/v1/distributors/${applicantId}/approve`)
        .set(as('admin'))
        .send({ routeIds: [3], primaryRouteId: 3 });
      expect(bad.body.error.details.fields[0]).toEqual({
        path: 'routeIds',
        code: 'validation.route.required',
      });
      const res = await request(app)
        .post(`/api/v1/distributors/${applicantId}/approve`)
        .set(as('admin'))
        .send({ routeIds: [1], primaryRouteId: 1 });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        status: 'ACTIVE',
        code: 'SD10003',
        routes: [{ id: 1, code: 'AYD-01', isPrimary: true }],
      });
      expect(
        await db.notification.count({
          where: { type: 'registration.approved', entityId: String(applicantId) },
        }),
      ).toBe(1);
      expect(
        (
          await request(app)
            .post(`/api/v1/distributors/${applicantId}/approve`)
            .set(as('admin'))
            .send({ routeIds: [1], primaryRouteId: 1 })
        ).status,
      ).toBe(409);
    });

    it('rejects an application with a reason', async () => {
      const pending = await db.distributor.findFirstOrThrow({
        where: { firmName: 'Phone Agency' },
      });
      const noReason = await request(app)
        .post(`/api/v1/distributors/${pending.id}/reject`)
        .set(as('admin'))
        .send({});
      expect(noReason.status).toBe(400);
      const res = await request(app)
        .post(`/api/v1/distributors/${pending.id}/reject`)
        .set(as('admin'))
        .send({ reason: 'GSTIN does not match' });
      expect(res.body.data).toMatchObject({
        status: 'REJECTED',
        statusReason: 'GSTIN does not match',
      });
    });

    it('adds an active distributor with its sign-in, once per idempotency key', async () => {
      const body = {
        firmName: 'Ram Janaki Traders',
        ownerName: 'Suresh',
        mobile: '9800000603',
        addressLine1: 'Market',
        city: 'Ayodhya',
        district: 'Ayodhya',
        state: 'Uttar Pradesh',
        pincode: '224001',
        routeIds: [2],
        primaryRouteId: 2,
      };
      const key = randomUUID();
      const first = await request(app)
        .post('/api/v1/distributors')
        .set(as('admin'))
        .set('Idempotency-Key', key)
        .send(body);
      expect(first.status).toBe(201);
      expect(first.body.data).toMatchObject({ code: 'SD10004', status: 'ACTIVE' });
      const repeat = await request(app)
        .post('/api/v1/distributors')
        .set(as('admin'))
        .set('Idempotency-Key', key)
        .send(body);
      expect(repeat.body.data.id).toBe(first.body.data.id);
      expect(
        await db.user.count({
          where: { distributorId: first.body.data.id, userType: 'DISTRIBUTOR' },
        }),
      ).toBe(1);
      const dup = await request(app)
        .post('/api/v1/distributors')
        .set(as('admin'))
        .send({ ...body, firmName: 'Another' });
      expect(dup.body.error.details.fields[0].path).toBe('mobile');
    });

    it('suspends with a reason and ends the distributor’s sessions; reactivates', async () => {
      expect((await request(app).get('/api/v1/auth/me').set(as('shiv'))).status).toBe(200);
      const noReason = await request(app)
        .patch('/api/v1/distributors/2/status')
        .set(as('admin'))
        .send({ status: 'SUSPENDED' });
      expect(noReason.body.error.details.fields[0].path).toBe('reason');
      const res = await request(app)
        .patch('/api/v1/distributors/2/status')
        .set(as('admin'))
        .send({ status: 'SUSPENDED', reason: 'Dues pending' });
      expect(res.body.data).toMatchObject({ status: 'SUSPENDED', statusReason: 'Dues pending' });
      expect((await request(app).get('/api/v1/auth/me').set(as('shiv'))).status).toBe(401);
      const wrongMove = await request(app)
        .patch('/api/v1/distributors/2/status')
        .set(as('admin'))
        .send({ status: 'INACTIVE', reason: 'x' });
      expect(wrongMove.status).toBe(409);
      const back = await request(app)
        .patch('/api/v1/distributors/2/status')
        .set(as('admin'))
        .send({ status: 'ACTIVE' });
      expect(back.body.data).toMatchObject({ status: 'ACTIVE', statusReason: null });
      tokens.shiv = await startSession(
        db,
        auth.keys,
        await db.user.findFirstOrThrow({ where: { distributorId: 2 } }),
        { deviceUid: 'shiv-2', platform: 'WEB' },
        { ip: null, userAgent: null, requestId: 't' },
        'test',
      ).then((s) => s.accessToken);
    });

    it('limits route-scoped staff to their routes (404 outside), with the approval queue in lists', async () => {
      expect((await request(app).get('/api/v1/distributors/1').set(as('opsLko'))).status).toBe(404);
      expect((await request(app).get('/api/v1/distributors/2').set(as('opsLko'))).status).toBe(200);
      const list = await request(app).get('/api/v1/distributors').set(as('opsLko'));
      const codes = list.body.data.map(
        (d: { code: string | null; status: string }) => d.code ?? d.status,
      );
      expect(codes).toContain('SD10002');
      expect(codes).not.toContain('SD10001');
      const stats = await request(app).get('/api/v1/distributors/stats').set(as('admin'));
      expect(stats.body.data).toMatchObject({ total: 5, active: 4, rejected: 1 });
    });

    it('changes a distributor with its version, and the sign-in follows the mobile', async () => {
      const d = (await request(app).get('/api/v1/distributors/1').set(as('admin'))).body.data;
      const body = {
        firmName: 'Govind Kumar Traders',
        ownerName: 'Govind Kumar',
        mobile: '9800000605',
        addressLine1: 'Main road',
        city: 'Ayodhya',
        district: 'Ayodhya',
        state: 'Uttar Pradesh',
        pincode: '224001',
        version: d.version,
      };
      const res = await request(app).patch('/api/v1/distributors/1').set(as('admin')).send(body);
      expect(res.body.data).toMatchObject({
        ownerName: 'Govind Kumar',
        mobile: '+919800000605',
        panMasked: 'ABXXX1234X',
      });
      expect((await db.user.findFirstOrThrow({ where: { distributorId: 1 } })).mobile).toBe(
        '+919800000605',
      );
      expect(
        (await request(app).patch('/api/v1/distributors/1').set(as('admin')).send(body)).status,
      ).toBe(409);
    });
  });

  describe('documents and bank details', () => {
    it('verifies or rejects a document (a reason for a rejection) and tells the distributor', async () => {
      const doc = await db.distributorDocument.findFirstOrThrow({
        where: { distributorId: applicantId, status: 'PENDING' },
      });
      const noReason = await request(app)
        .post(`/api/v1/distributors/${applicantId}/documents/${doc.id}/verify`)
        .set(as('admin'))
        .send({ decision: 'REJECTED' });
      expect(noReason.body.error.details.fields[0].path).toBe('remarks');
      const res = await request(app)
        .post(`/api/v1/distributors/${applicantId}/documents/${doc.id}/verify`)
        .set(as('admin'))
        .send({ decision: 'REJECTED', remarks: 'Blurred photo' });
      expect(res.body.data).toMatchObject({
        status: 'REJECTED',
        remarks: 'Blurred photo',
        documentTypeName: expect.any(String),
      });
      expect(await db.notification.count({ where: { type: 'document.rejected' } })).toBe(1);
      const list = await request(app)
        .get(`/api/v1/distributors/${applicantId}/documents`)
        .set(as('admin'));
      expect(list.body.data).toHaveLength(2);
    });

    it('shows bank numbers masked; reveals only with the permission, audited', async () => {
      const list = await request(app).get('/api/v1/distributors/1/bank-accounts').set(as('admin'));
      expect(list.body.data[0]).toMatchObject({
        accountNumberMasked: 'XXXXXXX9012',
        ifsc: 'SBIN0001234',
        verificationStatus: 'PENDING',
      });
      expect(JSON.stringify(list.body)).not.toContain('123456789012');
      const id = list.body.data[0].id;
      const opsTry = await request(app)
        .post(`/api/v1/distributors/2/bank-accounts/${id}/reveal`)
        .set(as('opsLko'));
      expect(opsTry.status).toBe(403);
      const revealed = await request(app)
        .post(`/api/v1/distributors/1/bank-accounts/${id}/reveal`)
        .set(as('super'));
      expect(revealed.body.data).toEqual({ accountNumber: '123456789012' });
      const log = await db.auditLog.findFirstOrThrow({ where: { action: 'bank.reveal' } });
      expect(JSON.stringify(log.after)).not.toContain('123456789012');
      const verified = await request(app)
        .post(`/api/v1/distributors/1/bank-accounts/${id}/verify`)
        .set(as('admin'))
        .send({ decision: 'VERIFIED' });
      expect(verified.body.data.verificationStatus).toBe('VERIFIED');
    });

    it('shows a distributor its own profile', async () => {
      const res = await request(app).get('/api/v1/me/profile').set(as('govind'));
      expect(res.status).toBe(200);
      expect(res.body.data.distributor).toMatchObject({ id: 1, code: 'SD10001' });
      expect(res.body.data.bankAccounts[0].accountNumberMasked).toBe('XXXXXXX9012');
      expect(res.body.data.support).toHaveProperty('phone');
    });
  });

  describe('retailers', () => {
    const shop = {
      shopName: 'Gupta General Store',
      ownerName: 'Ramesh Gupta',
      mobile: '9800000701',
      routeId: 1,
      city: 'Ayodhya',
    };
    let retailerId = 0;

    it('a distributor adds to its own list (the id comes from the session), once per mobile', async () => {
      const res = await request(app)
        .post('/api/v1/retailers')
        .set(as('govind'))
        .send({ ...shop, distributorId: 2 });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        distributorId: 1,
        distributorName: 'Govind Kumar Traders',
        routeName: 'Ayodhya - 01',
        code: 'R10001',
        status: 'ACTIVE',
        latitude: null,
      });
      retailerId = res.body.data.id;
      const dup = await request(app)
        .post('/api/v1/retailers')
        .set(as('govind'))
        .send({ ...shop, shopName: 'Another' });
      expect(dup.body.error.details.fields[0].path).toBe('mobile');
      const notMyRoute = await request(app)
        .post('/api/v1/retailers')
        .set(as('govind'))
        .send({ ...shop, mobile: '9800000702', routeId: 2 });
      expect(notMyRoute.body.error.details.fields[0].path).toBe('routeId');
    });

    it('returns the same retailer when an offline record is sent again', async () => {
      const clientRef = randomUUID();
      const body = { ...shop, shopName: 'Offline Shop', mobile: '9800000703', clientRef };
      const a = await request(app).post('/api/v1/retailers').set(as('govind')).send(body);
      const b = await request(app).post('/api/v1/retailers').set(as('govind')).send(body);
      expect(a.status).toBe(201);
      expect(b.status).toBe(200);
      expect(b.body.data.id).toBe(a.body.data.id);
    });

    it('keeps each distributor to its own retailers and staff to their routes', async () => {
      expect(
        (await request(app).get(`/api/v1/retailers/${retailerId}`).set(as('shiv'))).status,
      ).toBe(404);
      expect(
        (await request(app).get(`/api/v1/retailers/${retailerId}`).set(as('opsLko'))).status,
      ).toBe(404);
      const govindList = await request(app)
        .get('/api/v1/retailers')
        .query({ distributorId: 2 })
        .set(as('govind'));
      expect(
        govindList.body.data.every((r: { distributorId: number }) => r.distributorId === 1),
      ).toBe(true);
      const stats = await request(app).get('/api/v1/retailers/stats').set(as('govind'));
      expect(stats.body.data).toEqual({ total: 2, active: 2, inactive: 0, missingLocation: 2 });
      const search = await request(app)
        .get('/api/v1/retailers')
        .query({ q: '0701' })
        .set(as('admin'));
      expect(search.body.data.map((r: { shopName: string }) => r.shopName)).toEqual([
        'Gupta General Store',
      ]);
    });

    it('changes with a version, deactivates with a reason, and moves to another distributor with history', async () => {
      const r = (await request(app).get(`/api/v1/retailers/${retailerId}`).set(as('govind'))).body
        .data;
      const edit = await request(app)
        .patch(`/api/v1/retailers/${retailerId}`)
        .set(as('govind'))
        .send({ ...shop, shopName: 'Gupta Store', version: r.version });
      expect(edit.body.data).toMatchObject({ shopName: 'Gupta Store', version: r.version + 1 });
      expect(
        (
          await request(app)
            .patch(`/api/v1/retailers/${retailerId}`)
            .set(as('govind'))
            .send({ ...shop, version: r.version })
        ).status,
      ).toBe(409);
      const noReason = await request(app)
        .patch(`/api/v1/retailers/${retailerId}/status`)
        .set(as('govind'))
        .send({ status: 'INACTIVE' });
      expect(noReason.body.error.details.fields[0].path).toBe('reason');
      const off = await request(app)
        .patch(`/api/v1/retailers/${retailerId}/status`)
        .set(as('govind'))
        .send({ status: 'INACTIVE', reason: 'Shop closed' });
      expect(off.body.data).toMatchObject({ status: 'INACTIVE', statusReason: 'Shop closed' });
      const move = await request(app)
        .post(`/api/v1/retailers/${retailerId}/reassign`)
        .set(as('admin'))
        .send({ distributorId: 2, routeId: 2, reason: 'Moved area' });
      expect(move.body.data).toMatchObject({ distributorId: 2, routeId: 2 });
      const history = await request(app)
        .get(`/api/v1/retailers/${retailerId}/history`)
        .set(as('admin'));
      expect(history.body.data[0]).toMatchObject({
        fromDistributorName: 'Govind Kumar Traders',
        toDistributorName: 'Shiv Shakti Dairy',
        reason: 'Moved area',
        byName: 'Admin',
      });
    });

    it('will not take a route away from a distributor while retailers are on it', async () => {
      const res = await request(app)
        .put('/api/v1/distributors/1/routes')
        .set(as('admin'))
        .send({ routeIds: [2], primaryRouteId: 2 });
      expect(res.body.error.details.fields[0]).toMatchObject({
        path: 'routeIds',
        code: 'validation.route.hasRetailers',
        params: { count: 1 },
      });
    });
  });

  it("saves a shop's GPS location from the phone (FR-RET-06)", async () => {
    const shop = await db.retailer.create({
      data: {
        code: 'R19999',
        shopName: 'Location Test Shop',
        distributorId: 1,
        routeId: 1,
        mobile: '+919800009999',
      },
    });
    const res = await request(app)
      .put(`/api/v1/retailers/${shop.id}/location`)
      .set(as('govind'))
      .send({ latitude: 26.7922, longitude: 82.1998, accuracyM: 12 })
      .expect(200);
    expect(res.body.data).toMatchObject({
      latitude: 26.7922,
      longitude: 82.1998,
      locationAccuracyM: 12,
    });
    expect(res.body.data.locationCapturedAt).not.toBeNull();
    // Another distributor's shop is not found; a point outside the earth is refused.
    await request(app)
      .put(`/api/v1/retailers/${shop.id}/location`)
      .set(as('shiv'))
      .send({ latitude: 1, longitude: 1, accuracyM: 5 })
      .expect(404);
    await request(app)
      .put(`/api/v1/retailers/${shop.id}/location`)
      .set(as('govind'))
      .send({ latitude: 120, longitude: 1, accuracyM: 5 })
      .expect(400);
  });
});
