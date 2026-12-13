import {HttpStatus} from '@nestjs/common'
import {NodeAdapter, NestNodeApplication} from '@nestjs/platform-node'
import {Test, TestingModule} from '@nestjs/testing'
import request from 'supertest'
import {AuthModule} from '../src/auth/auth.module.js'

describe('AuthController (e2e)', () => {
  let app: NestNodeApplication

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AuthModule]
    }).compile()

    app = moduleFixture.createNestApplication<NestNodeApplication>(
      new NodeAdapter()
    )
    app.enableCsrfProtection()
    await app.init()
  })

  it('/api/v1/auth (GET) requires access cookie', () => {
    return request(app.getHttpServer())
      .get('/api/v1/auth')
      .expect(HttpStatus.UNAUTHORIZED)
  })

  it('/api/v1/auth/renew (POST) requires refresh cookie', () => {
    return request(app.getHttpServer())
      .post('/api/v1/auth/renew')
      .expect(HttpStatus.UNAUTHORIZED)
  })

  it('/api/v1/auth (POST) logs in and allows session + renew', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth')
      .send({
        login: 'alice',
        password: 'P@$$w0rd!'
      })
      .expect(HttpStatus.OK)

    const cookies = loginRes.headers['set-cookie']

    await request(app.getHttpServer())
      .get('/api/v1/auth')
      .set('Cookie', cookies)
      .expect(HttpStatus.OK)

    await request(app.getHttpServer())
      .post('/api/v1/auth/renew')
      .set('Cookie', cookies)
      .set('Sec-Fetch-Site', 'cross-site')
      .expect(HttpStatus.FORBIDDEN)

    await request(app.getHttpServer())
      .post('/api/v1/auth/renew')
      .set('Cookie', cookies)
      .set('Sec-Fetch-Site', 'same-origin')
      .expect(HttpStatus.OK)
  })
})
