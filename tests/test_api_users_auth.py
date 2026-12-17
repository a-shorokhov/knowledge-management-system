"""HTTP contract tests for the users/auth zone of docs/openapi.yaml.

Covers registration, login, the own-profile read (``GET /auth/me``) and the
owner-only profile writes (``PATCH``/``DELETE /users/{user_id}``), plus the two
retired directory reads (``GET /users``, ``GET /users/{user_id}``) as absences.

The suite runs the real ASGI app from tests/test_erd.py and deliberately removes
the ``get_current_user`` override installed by that fixture (see
``HTTPTestCase.setUp``) so every request below travels through the real bearer
token dependency, JWT decoding and ``require_user_owner`` check.
"""

import asyncio
import json
import time
import types
import unittest

import jwt as pyjwt
from sqlalchemy.exc import IntegrityError

import test_erd as runtime
from core.security import hash_password
from repositories.users import (
    EmailAlreadyExistsError,
    UserAlreadyExistsError,
    UserRepository,
)


SECRET_KEY = runtime.config.settings.SECRET_KEY.get_secret_value()

REGISTER = '/auth/register'
LOGIN = '/auth/login'
ME = '/auth/me'
USERS = '/users'
FORM_HEADERS = {'Content-Type': 'application/x-www-form-urlencoded'}


class HTTPTestCase(unittest.TestCase):
    """In-process ASGI client that uses the real JWT authentication path."""

    def setUp(self):
        self.fixture = runtime.ERDTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.tearDown)
        self.app = runtime.app
        self.db = self.fixture.db
        # ERDTests authenticates as user 1 through a dependency override; the
        # users/auth contract is about the real token dependency, so drop it.
        del self.app.dependency_overrides[runtime.get_current_user]

    def request(self, method, path, body=None, headers=None, raw=None):
        async def invoke():
            data = raw if raw is not None else json.dumps(body).encode() if body is not None else b''
            request_headers = [(b'content-type', b'application/json')] if raw is None else []
            request_headers += [(key.lower().encode(), value.encode()) for key, value in (headers or {}).items()]
            messages = []
            sent = False

            async def receive():
                nonlocal sent
                if sent:
                    return {'type': 'http.disconnect'}
                sent = True
                return {'type': 'http.request', 'body': data, 'more_body': False}

            async def send(message):
                messages.append(message)

            await self.app({
                'type': 'http', 'asgi': {'version': '3.0'}, 'http_version': '1.1',
                'method': method, 'scheme': 'http', 'path': path, 'raw_path': path.encode(),
                'query_string': b'', 'root_path': '', 'headers': request_headers,
                'server': ('test', 80), 'client': ('test', 1),
            }, receive, send)
            start = next(message for message in messages if message['type'] == 'http.response.start')
            response_headers = {key.decode(): value.decode() for key, value in start['headers']}
            data = b''.join(message.get('body', b'') for message in messages if message['type'] == 'http.response.body')
            try:
                response = json.loads(data) if data else None
            except ValueError:
                response = data.decode()
            return start['status'], response_headers, response

        return asyncio.run(invoke())

    # --- helpers -------------------------------------------------------

    def token(self, user_id=1, username='user1', claims=None, secret=None, exp=None):
        payload = {'username': username, 'user_id': user_id}
        payload['exp'] = int(time.time()) + 30 * 60 if exp is None else exp
        if claims is not None:
            payload = claims
        return pyjwt.encode(payload, secret or SECRET_KEY, algorithm='HS256')

    @staticmethod
    def auth(token):
        return {'Authorization': f'Bearer {token}'}

    def set_password(self, user_id, password):
        user = self.db.get(runtime.User, user_id)
        user.hashed_password = hash_password(password)
        self.db.commit()

    def register(self, username, email, password='Password1'):
        status, _, body = self.request(
            'POST', REGISTER, {'username': username, 'email': email, 'password': password})
        self.assertEqual(status, 201, body)
        return body

    def login(self, username, password):
        return self.request(
            'POST', LOGIN, raw=f'username={username}&password={password}'.encode(), headers=FORM_HEADERS)

    def login_token(self, username, password):
        status, _, body = self.login(username, password)
        self.assertEqual(status, 200, body)
        return body['access_token']

    def assert_error(self, response, status, code, field=None, context=None):
        actual_status, headers, body = response
        self.assertEqual(actual_status, status, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'error'})
        error = body['error']
        self.assertEqual(set(error), {'ErrorCode', 'ErrorMessage', 'ErrorField', 'ErrorContext'})
        self.assertEqual(error['ErrorCode'], code)
        self.assertIsInstance(error['ErrorMessage'], str)
        self.assertTrue(error['ErrorMessage'])
        self.assertEqual(error['ErrorField'], field)
        self.assertEqual(error['ErrorContext'], context)
        return error

    def assert_profile(self, body, user_id, username, email):
        self.assertEqual(set(body), {'id', 'username', 'email'})
        self.assertEqual(body['id'], user_id)
        self.assertEqual(body['username'], username)
        self.assertEqual(body['email'], email)

    def assert_validation_error(self, response, loc, error_type=None):
        status, headers, body = response
        self.assertEqual(status, 422, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'detail'})
        item = next((entry for entry in body['detail'] if entry['loc'] == loc), None)
        self.assertIsNotNone(item, body['detail'])
        self.assertIn('msg', item)
        if error_type is not None:
            self.assertEqual(item['type'], error_type)
        return item


class RegistrationTests(HTTPTestCase):
    def test_register_returns_profile_without_token(self):
        status, headers, body = self.request(
            'POST', REGISTER,
            {'username': 'newbie', 'email': 'newbie@example.com', 'password': 'Password1'})

        self.assertEqual(status, 201)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assert_profile(body, 3, 'newbie', 'newbie@example.com')
        self.assertNotIn('access_token', body)
        self.assertNotIn('token_type', body)
        self.assertNotIn('password', body)
        # The stored password is usable and never returned.
        self.assertEqual(self.login('newbie', 'Password1')[0], 200)

    def test_register_ignores_unknown_fields(self):
        status, _, body = self.request(
            'POST', REGISTER,
            {'username': 'extra1', 'email': 'extra1@example.com', 'password': 'Password1',
             'role': 'admin', 'is_superuser': True})

        self.assertEqual(status, 201)
        self.assert_profile(body, 3, 'extra1', 'extra1@example.com')

    def test_register_accepts_boundary_values(self):
        self.register('user', 'short-name@example.com')
        self.register('a' * 32, 'long-name@example.com', password='Pass1234')

    def test_register_rejects_existing_username(self):
        error = self.assert_error(
            self.request('POST', REGISTER,
                         {'username': 'user1', 'email': 'other@example.com', 'password': 'Password1'}),
            400, 'USER_ALREADY_EXISTS', field='username')
        self.assertEqual(self.db.query(runtime.User).count(), 2)

    def test_register_rejects_existing_email(self):
        # PostgreSQL reports the conflict as 23505 on uq_users_email; SQLite in
        # the shared harness has no pgcode, so the repository seam below returns
        # the same domain error the PostgreSQL mapping produces
        # (see UserRepositoryConstraintTests for that mapping).
        repository = CollidingEmailUserRepository(self.db)
        self.app.dependency_overrides[UserRepository] = lambda: repository

        self.assert_error(
            self.request('POST', REGISTER,
                         {'username': 'fresh', 'email': 'user1@example.com', 'password': 'Password1'}),
            400, 'EMAIL_ALREADY_EXISTS', field='email')

    def test_register_rejects_invalid_payloads(self):
        cases = [
            ({'username': 'abc', 'email': 'abc@example.com', 'password': 'Password1'},
             ['body', 'username'], 'string_too_short'),
            ({'username': 'a' * 33, 'email': 'abc@example.com', 'password': 'Password1'},
             ['body', 'username'], 'string_too_long'),
            ({'username': 'bademail', 'email': 'not-an-email', 'password': 'Password1'},
             ['body', 'email'], None),
            ({'username': 'shortpw', 'email': 'shortpw@example.com', 'password': 'Pass123'},
             ['body', 'password'], None),
            ({'username': 'noupper', 'email': 'noupper@example.com', 'password': 'password1'},
             ['body', 'password'], None),
            ({'username': 'nodigit', 'email': 'nodigit@example.com', 'password': 'Passwordd'},
             ['body', 'password'], None),
            ({'username': 'noalpha', 'email': 'noalpha@example.com', 'password': '12345678'},
             ['body', 'password'], None),
            ({'email': 'missing@example.com', 'password': 'Password1'},
             ['body', 'username'], 'missing'),
        ]
        for payload, loc, error_type in cases:
            with self.subTest(loc=loc, error_type=error_type):
                response = self.request('POST', REGISTER, payload)
                item = self.assert_validation_error(response, loc, error_type)
                if loc == ['body', 'password']:
                    self.assertNotIn('input', item)
        self.assertEqual(self.db.query(runtime.User).count(), 2)

    def test_register_malformed_json_is_validation_not_transport_error(self):
        response = self.request(
            'POST', REGISTER, raw=b'{"username": ', headers={'Content-Type': 'application/json'})

        status, _, body = response
        self.assertEqual(status, 422)
        self.assertEqual(set(body), {'detail'})
        self.assertEqual(body['detail'][0]['type'], 'json_invalid')


class LoginTests(HTTPTestCase):
    def setUp(self):
        super().setUp()
        self.set_password(1, 'Password1')

    def test_login_returns_bearer_jwt_with_contract_claims(self):
        before = int(time.time())
        status, headers, body = self.login('user1', 'Password1')

        self.assertEqual(status, 200)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'access_token', 'token_type'})
        self.assertEqual(body['token_type'], 'bearer')
        self.assertEqual(pyjwt.get_unverified_header(body['access_token'])['alg'], 'HS256')
        claims = pyjwt.decode(body['access_token'], SECRET_KEY, algorithms=['HS256'])
        self.assertEqual(set(claims), {'exp', 'username', 'user_id'})
        self.assertEqual(claims['username'], 'user1')
        self.assertEqual(claims['user_id'], 1)
        self.assertLessEqual(abs(claims['exp'] - (before + 30 * 60)), 60)

    def test_login_rejects_email_as_username(self):
        self.set_password(1, 'Password1')
        response = self.login('user1%40example.com', 'Password1')

        self.assert_error(response, 401, 'INCORRECT_CREDENTIALS')
        self.assertEqual(response[1]['www-authenticate'], 'Bearer')

    def test_login_accepts_optional_oauth_form_fields(self):
        status, _, body = self.request(
            'POST', LOGIN,
            raw=b'username=user1&password=Password1&grant_type=password&scope=read&client_id=web&client_secret=secret',
            headers=FORM_HEADERS)

        self.assertEqual(status, 200, body)
        self.assertEqual(set(body), {'access_token', 'token_type'})

    def test_login_validates_form_contract(self):
        item = self.assert_validation_error(
            self.request('POST', LOGIN, raw=b'username=user1&password=Password1&grant_type=refresh_token',
                         headers=FORM_HEADERS),
            ['body', 'grant_type'], 'string_pattern_mismatch')
        self.assertEqual(item['ctx']['pattern'], '^password$')

        self.assert_validation_error(
            self.request('POST', LOGIN, raw=b'username=user1', headers=FORM_HEADERS),
            ['body', 'password'], 'missing')


class CurrentUserTests(HTTPTestCase):
    def setUp(self):
        super().setUp()
        self.set_password(1, 'Password1')

    def test_me_returns_profile_of_token_owner(self):
        token = self.login_token('user1', 'Password1')

        status, headers, body = self.request('GET', ME, headers=self.auth(token))

        self.assertEqual(status, 200)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assert_profile(body, 1, 'user1', 'user1@example.com')

    def test_me_rejects_invalid_token_variants(self):
        expired = self.token(exp=int(time.time()) - 60)
        foreign_signature = self.token(secret='another-secret-key-0123456789abcdef')
        missing_user_id = self.token(claims={'exp': int(time.time()) + 600, 'username': 'user1'})
        mismatched_user_id = self.token(user_id=2, username='user1')
        string_user_id = self.token(claims={'exp': int(time.time()) + 600, 'username': 'user1',
                                           'user_id': '1'})
        unknown_user = self.token(user_id=42, username='ghost')
        for label, token in [
            ('expired', expired),
            ('foreign_signature', foreign_signature),
            ('missing_user_id', missing_user_id),
            ('mismatched_user_id', mismatched_user_id),
            ('string_user_id', string_user_id),
            ('unknown_user', unknown_user),
        ]:
            with self.subTest(label=label):
                response = self.request('GET', ME, headers=self.auth(token))
                self.assert_error(response, 401, 'INVALID_TOKEN')
                self.assertEqual(response[1]['www-authenticate'], 'Bearer')


class UserWriteAuthenticationTests(HTTPTestCase):
    """The owner-only writes are the only operations left on /users/{user_id}."""

    def test_user_writes_require_authentication(self):
        cases = [
            ('PATCH', '/users/1', {'email': 'new@example.com'}),
            ('DELETE', '/users/1', None),
        ]
        for method, path, body in cases:
            with self.subTest(method=method, path=path):
                response = self.request(method, path, body)
                self.assert_error(response, 401, 'AUTHENTICATION_REQUIRED')
                self.assertEqual(response[1]['www-authenticate'], 'Bearer')
        self.assertEqual(self.db.get(runtime.User, 1).email, 'user1@example.com')


class RetiredDirectoryReadTests(HTTPTestCase):
    """The user directory reads are gone, for anonymous and bearer callers alike."""

    def test_users_collection_is_not_served(self):
        callers = [
            ('anonymous', None),
            ('bearer', self.auth(self.token(user_id=2, username='user2'))),
        ]
        for label, headers in callers:
            with self.subTest(caller=label):
                status, response_headers, body = self.request('GET', USERS, headers=headers)
                self.assertEqual(status, 404, body)
                self.assertEqual(response_headers['content-type'], 'application/json')
                self.assertEqual(body, {'detail': 'Not Found'})

    def test_user_item_has_no_read_method(self):
        status, headers, body = self.request(
            'GET', '/users/1', headers=self.auth(self.token(user_id=2, username='user2')))

        self.assertEqual(status, 405, body)
        self.assertEqual(body, {'detail': 'Method Not Allowed'})
        # The router reports only one of the write routes in Allow, so assert that
        # the retired read method is absent rather than a fixed ordering.
        allowed = {method.strip() for method in headers['allow'].split(',')}
        self.assertNotIn('GET', allowed)
        self.assertIn('PATCH', allowed)


class ProfileUpdateTests(HTTPTestCase):
    def test_patch_updates_own_email_and_keeps_username(self):
        token = self.token()
        status, _, body = self.request(
            'PATCH', '/users/1', {'email': 'changed@example.com'}, headers=self.auth(token))

        self.assertEqual(status, 200)
        self.assert_profile(body, 1, 'user1', 'changed@example.com')
        stored = self.request('GET', ME, headers=self.auth(token))
        self.assertEqual(stored[0], 200, stored[2])
        self.assert_profile(stored[2], 1, 'user1', 'changed@example.com')

    def test_patch_password_rotates_credentials(self):
        self.set_password(1, 'Password1')
        status, _, body = self.request(
            'PATCH', '/users/1', {'password': 'NewPassw0rd'}, headers=self.auth(self.token()))

        self.assertEqual(status, 200)
        self.assertNotIn('password', body)
        self.assertNotIn('hashed_password', body)
        self.assertEqual(self.login('user1', 'Password1')[0], 401)
        self.assertEqual(self.login('user1', 'NewPassw0rd')[0], 200)

    def test_patch_ignores_nulls_and_unknown_fields(self):
        status, _, body = self.request(
            'PATCH', '/users/1',
            {'email': None, 'password': None, 'username': 'hacked', 'id': 2},
            headers=self.auth(self.token()))

        self.assertEqual(status, 200)
        self.assert_profile(body, 1, 'user1', 'user1@example.com')
        self.assertEqual(self.db.get(runtime.User, 2).username, 'user2')

    def test_patch_rejects_invalid_payloads(self):
        token = self.token()
        cases = [
            ({'email': ''}, ['body', 'email']),
            ({'email': 'not-an-email'}, ['body', 'email']),
            ({'password': 'Password1'[:7]}, ['body', 'password']),
            ({'password': 'password1'}, ['body', 'password']),
        ]
        for payload, loc in cases:
            with self.subTest(payload=payload):
                response = self.request('PATCH', '/users/1', payload, headers=self.auth(token))
                self.assert_validation_error(response, loc)

    def test_patch_rejects_foreign_account_with_real_token(self):
        response = self.request(
            'PATCH', '/users/1', {'email': 'stolen@example.com'},
            headers=self.auth(self.token(user_id=2, username='user2')))

        self.assert_error(response, 403, 'ACCOUNT_ACCESS_DENIED')
        self.assertEqual(self.db.get(runtime.User, 1).email, 'user1@example.com')

    def test_patch_returns_404_when_account_disappears_after_auth(self):
        # Contract: USER_NOT_FOUND is possible when the row vanishes between the
        # token check and the service read; only auth can be stubbed for that.
        self.app.dependency_overrides[runtime.get_current_user] = lambda: {
            'id': 7, 'username': 'ghost', 'email': 'ghost@example.com'}

        error = self.assert_error(
            self.request('PATCH', '/users/7', {'email': 'ghost@example.com'}),
            404, 'USER_NOT_FOUND')
        self.assertEqual(error['ErrorMessage'], 'Пользователь не найден')


class AccountDeletionTests(HTTPTestCase):
    def test_delete_removes_account_and_invalidates_token(self):
        self.register('gone1', 'gone1@example.com')
        token = self.login_token('gone1', 'Password1')

        status, headers, body = self.request('DELETE', '/users/3', headers=self.auth(token))

        self.assertEqual(status, 200)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(body, {'success': True, 'message': 'Пользователь удалён'})
        self.assert_error(self.request('GET', ME, headers=self.auth(token)), 401, 'INVALID_TOKEN')
        self.assert_error(self.login('gone1', 'Password1'), 401, 'INCORRECT_CREDENTIALS')
        self.assertIsNone(self.db.get(runtime.User, 3))
        # The other fixture account is untouched and still reads its own profile.
        surviving = self.request(
            'GET', ME, headers=self.auth(self.token(user_id=2, username='user2')))
        self.assertEqual(surviving[0], 200, surviving[2])
        self.assert_profile(surviving[2], 2, 'user2', 'user2@example.com')

    def test_delete_rejected_when_account_owns_module(self):
        self.assert_error(
            self.request('DELETE', '/users/1', headers=self.auth(self.token())),
            409, 'USER_HAS_CONTENT')
        self.assertIsNotNone(self.db.get(runtime.User, 1))
        self.assertIsNotNone(self.fixture.modules.get_module_by_id(self.fixture.module['id'], 1))

    def test_delete_rejected_when_account_owns_only_files(self):
        self.register('fileuser', 'fileuser@example.com')
        self.db.add(runtime.StoredFile(
            bucket='fake-test-bucket', storage_key='users-auth-file', original_filename='a.txt',
            mime_type='text/plain', size_bytes=1, uploaded_by_id=3))
        self.db.commit()

        self.assert_error(
            self.request('DELETE', '/users/3', headers=self.auth(self.login_token('fileuser', 'Password1'))),
            409, 'USER_HAS_CONTENT')
        self.assertIsNotNone(self.db.get(runtime.User, 3))

    def test_delete_rejects_foreign_account_with_real_token(self):
        response = self.request(
            'DELETE', '/users/1', headers=self.auth(self.token(user_id=2, username='user2')))

        self.assert_error(response, 403, 'ACCOUNT_ACCESS_DENIED')
        self.assertIsNotNone(self.db.get(runtime.User, 1))

    def test_delete_returns_404_when_account_disappears_after_auth(self):
        self.app.dependency_overrides[runtime.get_current_user] = lambda: {
            'id': 7, 'username': 'ghost', 'email': 'ghost@example.com'}

        error = self.assert_error(self.request('DELETE', '/users/7'), 404, 'USER_NOT_FOUND')
        self.assertEqual(error['ErrorMessage'], 'Пользователь не найден')


class AccountLifecycleFlowTests(HTTPTestCase):
    def test_register_login_rotate_password_and_delete_flow(self):
        self.register('flowuser', 'flow@example.com')
        token = self.login_token('flowuser', 'Password1')
        self.assert_profile(self.request('GET', ME, headers=self.auth(token))[2], 3, 'flowuser', 'flow@example.com')

        status, _, patched = self.request(
            'PATCH', '/users/3', {'email': 'flow2@example.com', 'password': 'Rotated123'},
            headers=self.auth(token))
        self.assertEqual(status, 200)
        self.assertEqual(patched['email'], 'flow2@example.com')
        self.assertEqual(self.login('flowuser', 'Password1')[0], 401)
        token = self.login_token('flowuser', 'Rotated123')

        status, _, module = self.request(
            'POST', '/modules', {'title': 'Flow module', 'description': ''}, headers=self.auth(token))
        self.assertEqual(status, 201)
        self.assertEqual(module['owner_id'], 3)

        self.assert_error(
            self.request('DELETE', '/users/3', headers=self.auth(token)), 409, 'USER_HAS_CONTENT')
        self.assertEqual(self.request('DELETE', f"/modules/{module['id']}", headers=self.auth(token))[0], 200)

        status, _, body = self.request('DELETE', '/users/3', headers=self.auth(token))
        self.assertEqual(status, 200)
        self.assertEqual(body, {'success': True, 'message': 'Пользователь удалён'})
        self.assert_error(self.login('flowuser', 'Rotated123'), 401, 'INCORRECT_CREDENTIALS')
        self.assertEqual(
            [user.id for user in self.db.query(runtime.User).order_by(runtime.User.id)], [1, 2])
        self.assert_profile(self.request('GET', ME, headers=self.auth(self.token()))[2],
                            1, 'user1', 'user1@example.com')

    def test_delete_user_after_material_cleanup_flow(self):
        self.register('author', 'author@example.com')
        token = self.login_token('author', 'Password1')
        status, _, module = self.request(
            'POST', '/modules', {'title': 'Materials module', 'description': ''}, headers=self.auth(token))
        self.assertEqual(status, 201)
        status, _, launch = self.request(
            'POST', f"/modules/{module['id']}/launches",
            runtime.ERDTests.run_data('Auth flow launch'), headers=self.auth(token))
        self.assertEqual(status, 201)

        boundary = 'users-auth-multipart'
        body = (
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="notes.txt"\r\n'
            f'Content-Type: text/plain\r\n\r\na\r\n--{boundary}--\r\n'
        ).encode()
        status, _, stored_file = self.request(
            'POST', '/stored-files', raw=body,
            headers={'content-type': f'multipart/form-data; boundary={boundary}',
                     **self.auth(token)})
        self.assertEqual(status, 201, stored_file)
        self.assertEqual(stored_file['uploaded_by_id'], 3)
        status, _, material = self.request(
            'POST', f"/launches/{launch['id']}/materials",
            {'stored_file_id': stored_file['id'], 'title': 'Lecture'},
            headers=self.auth(token))
        self.assertEqual(status, 201, material)
        self.assertEqual(material['stored_file_id'], stored_file['id'])
        self.assertEqual(material['launch_id'], launch['id'])

        self.assert_error(
            self.request('DELETE', '/users/3', headers=self.auth(token)), 409, 'USER_HAS_CONTENT')
        self.assertEqual(self.request('DELETE', f"/modules/{module['id']}", headers=self.auth(token))[0], 200)

        status, _, remaining = self.request(
            'GET', f"/stored-files/{stored_file['id']}", headers=self.auth(token))
        self.assertEqual(status, 200, remaining)
        self.assertEqual(remaining['uploaded_by_id'], 3)
        self.assertEqual(remaining['usage_count'], 0)
        self.assertIsNotNone(self.db.get(runtime.StoredFile, stored_file['id']))
        self.assertEqual(len(self.fixture.storage.objects), 1)

        self.assert_error(
            self.request('DELETE', '/users/3', headers=self.auth(token)), 409, 'USER_HAS_CONTENT')
        self.assertIsNotNone(self.db.get(runtime.User, 3))

        status, _, deleted_file = self.request(
            'DELETE', f"/stored-files/{stored_file['id']}", headers=self.auth(token))
        self.assertEqual(status, 200, deleted_file)
        self.assertIsNone(self.db.get(runtime.StoredFile, stored_file['id']))
        self.assertEqual(self.fixture.storage.objects, {})

        status, _, deleted = self.request('DELETE', '/users/3', headers=self.auth(token))
        self.assertEqual(status, 200)
        self.assertEqual(deleted, {'success': True, 'message': 'Пользователь удалён'})
        self.assertIsNone(self.db.get(runtime.User, 3))
        self.assertIsNone(self.db.get(runtime.StoredFile, stored_file['id']))


class CollidingEmailUserRepository(UserRepository):
    """Raises the domain error that PostgreSQL's uq_users_email mapping produces.

    The shared harness runs on SQLite, which reports no pgcode/constraint name,
    so the unique-violation branch cannot be reached through the real repository
    there. UserRepositoryConstraintTests exercises that mapping directly.
    """

    def create_user(self, username, email, hashed_password):
        raise EmailAlreadyExistsError()

    def edit_user(self, user_id, upd_data):
        raise EmailAlreadyExistsError()


class PgConstraintViolation(Exception):
    def __init__(self, pgcode, constraint_name):
        super().__init__('fake driver error')
        self.pgcode = pgcode
        self.diag = types.SimpleNamespace(constraint_name=constraint_name)


class FailingSession:
    def __init__(self, orig):
        self.orig = orig
        self.rolled_back = False

    def add(self, instance):
        self.instance = instance

    def commit(self):
        raise IntegrityError('UPDATE users SET email=?', {}, self.orig)

    def rollback(self):
        self.rolled_back = True


class UserRepositoryConstraintTests(unittest.TestCase):
    """Unique violations are mapped by constraint name, not by message text."""

    def test_pg_unique_violations_map_to_domain_errors(self):
        cases = [
            ('uq_users_username', UserAlreadyExistsError),
            ('uq_users_email', EmailAlreadyExistsError),
        ]
        for constraint, expected in cases:
            with self.subTest(constraint=constraint):
                session = FailingSession(PgConstraintViolation('23505', constraint))
                repository = UserRepository(session)
                with self.assertRaises(expected):
                    repository.create_user('someone', 'someone@example.com', 'hashed')
                self.assertTrue(session.rolled_back)

    def test_other_constraint_violations_propagate(self):
        for pgcode, constraint in [('23505', 'uq_other_table'), ('23503', 'fk_users'), (None, None)]:
            with self.subTest(pgcode=pgcode, constraint=constraint):
                session = FailingSession(PgConstraintViolation(pgcode, constraint))
                repository = UserRepository(session)
                with self.assertRaises(IntegrityError):
                    repository.create_user('someone', 'someone@example.com', 'hashed')
                self.assertTrue(session.rolled_back)


if __name__ == '__main__':
    unittest.main()
