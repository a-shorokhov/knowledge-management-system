import { screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { AppRoutes } from '../../routes';
import { readSessionToken } from '../../utils/sessionToken';
import { server } from '../server';
import { renderWithProviders } from '../renderWithProviders';

const API = 'http://127.0.0.1:8000';

function businessError(ErrorCode: string, ErrorMessage: string, ErrorField: string | null) {
  return { error: { ErrorCode, ErrorMessage, ErrorField, ErrorContext: null } };
}

function recordLoginRequests() {
  const requests: Array<{ contentType: string | null; form: URLSearchParams }> = [];

  return {
    requests,
    async record(request: Request): Promise<void> {
      requests.push({
        contentType: request.headers.get('content-type'),
        form: new URLSearchParams(await request.text()),
      });
    },
  };
}

function renderLogin() {
  const user = userEvent.setup();
  const result = renderWithProviders(<AppRoutes />, { route: '/login' });

  return { ...result, user };
}

async function openRegistration() {
  const user = userEvent.setup();

  renderWithProviders(<AppRoutes />, { route: '/login' });
  await user.click(screen.getByRole('button', { name: 'Зарегистрироваться' }));

  return user;
}

describe('login screen', () => {
  it('renders the branded username/password form without an email field', () => {
    renderLogin();

    expect(screen.getByRole('heading', { name: 'С возвращением в Модуль!' })).toBeInTheDocument();
    expect(screen.getByText('Войдите в свой аккаунт')).toBeInTheDocument();
    expect(screen.getByText('Нет аккаунта?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Войти' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Зарегистрироваться' })).toBeInTheDocument();

    const username = screen.getByLabelText('Имя пользователя');
    expect(username).toHaveAttribute('autocomplete', 'username');
    expect(username).toHaveAttribute('required');

    const password = screen.getByLabelText('Пароль');
    expect(password).toHaveAttribute('type', 'password');
    expect(password).toHaveAttribute('autocomplete', 'current-password');
    expect(password).toHaveAttribute('required');

    expect(screen.queryByLabelText('Электронная почта')).not.toBeInTheDocument();
  });

  it('toggles password visibility with an accessible control', async () => {
    const { user } = renderLogin();

    await user.click(screen.getByRole('button', { name: 'Показать пароль' }));

    expect(screen.getByLabelText('Пароль')).toHaveAttribute('type', 'text');
    const hide = screen.getByRole('button', { name: 'Скрыть пароль' });
    expect(hide).toHaveAttribute('aria-pressed', 'true');

    await user.click(hide);

    expect(screen.getByLabelText('Пароль')).toHaveAttribute('type', 'password');
  });

  it('does not call the API when required credentials are missing', async () => {
    const requests: string[] = [];

    server.use(
      http.post(`${API}/auth/login`, () => {
        requests.push('login');
        return HttpResponse.json({ access_token: 'jwt-token', token_type: 'bearer' });
      }),
    );

    const { user } = renderLogin();
    await user.click(screen.getByRole('button', { name: 'Войти' }));

    expect(requests).toEqual([]);
  });

  it('submits URL-encoded credentials, keeps the password verbatim and starts the session', async () => {
    const transport = recordLoginRequests();

    server.use(
      http.post(`${API}/auth/login`, async ({ request }) => {
        await transport.record(request);
        return HttpResponse.json({ access_token: 'jwt-token', token_type: 'bearer' });
      }),
    );

    const { user } = renderLogin();
    await user.type(screen.getByLabelText('Имя пользователя'), 'teacher+qa@example.test');
    await user.type(screen.getByLabelText('Пароль'), ' Secret 123 ');
    await user.click(screen.getByRole('button', { name: 'Войти' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Модули' })).toBeInTheDocument();

    const [request] = transport.requests;
    expect(request?.contentType).toBe('application/x-www-form-urlencoded');
    expect(request?.form.get('username')).toBe('teacher+qa@example.test');
    expect(request?.form.get('password')).toBe(' Secret 123 ');
    expect(request?.form.has('email')).toBe(false);
    expect(readSessionToken()).toBe('jwt-token');
  });

  it('shows the credential error on 401 and keeps the form usable', async () => {
    server.use(
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json(businessError('INCORRECT_CREDENTIALS', 'Invalid username or password', null), {
          status: 401,
        }),
      ),
    );

    const { user } = renderLogin();
    await user.type(screen.getByLabelText('Имя пользователя'), 'teacher');
    await user.type(screen.getByLabelText('Пароль'), 'wrong-password');
    await user.click(screen.getByRole('button', { name: 'Войти' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Неверный логин или пароль');
    expect(screen.getByLabelText('Имя пользователя')).toHaveValue('teacher');
    expect(screen.getByLabelText('Пароль')).toHaveValue('wrong-password');
    expect(screen.getByRole('button', { name: 'Войти' })).toBeEnabled();
    expect(screen.getByRole('heading', { name: 'С возвращением в Модуль!' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: 'Модули' })).not.toBeInTheDocument();
    expect(readSessionToken()).toBeNull();
  });

  it('blocks a repeat submission while the login request is pending', async () => {
    const requests: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    server.use(
      http.post(`${API}/auth/login`, async () => {
        requests.push('login');
        await gate;
        return HttpResponse.json({ access_token: 'jwt-token', token_type: 'bearer' });
      }),
    );

    const { user } = renderLogin();
    await user.type(screen.getByLabelText('Имя пользователя'), 'teacher');
    await user.type(screen.getByLabelText('Пароль'), 'Secret123');

    try {
      const submit = screen.getByRole('button', { name: 'Войти' });
      await user.click(submit);
      await user.click(submit);

      expect(requests).toHaveLength(1);
      expect(submit).toBeDisabled();
    } finally {
      release();
    }
  });
});

describe('registration dialog', () => {
  it('opens a dialog with the registration fields and a cancel control', async () => {
    const user = await openRegistration();

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Имя пользователя')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Электронная почта')).toHaveAttribute('type', 'email');
    expect(within(dialog).getByLabelText('Пароль')).toHaveAttribute('autocomplete', 'new-password');
    expect(within(dialog).getByRole('button', { name: 'Зарегистрироваться' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /Отмена|Закрыть/ })).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /Отмена|Закрыть/ }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('registers without logging in, then prefills the username and focuses the password', async () => {
    const loginRequests: string[] = [];
    const registrationRequests: string[] = [];

    server.use(
      http.post(`${API}/auth/register`, async ({ request }) => {
        registrationRequests.push(await request.text());
        return HttpResponse.json(
          { id: 12, username: 'new-teacher', email: 'new@example.test' },
          { status: 201 },
        );
      }),
      http.post(`${API}/auth/login`, () => {
        loginRequests.push('login');
        return HttpResponse.json({ access_token: 'jwt-token', token_type: 'bearer' });
      }),
    );

    const user = await openRegistration();
    const dialog = await screen.findByRole('dialog');

    await user.type(within(dialog).getByLabelText('Имя пользователя'), 'new-teacher');
    await user.type(within(dialog).getByLabelText('Электронная почта'), 'new@example.test');
    await user.type(within(dialog).getByLabelText('Пароль'), 'Secret123');
    await user.click(within(dialog).getByRole('button', { name: 'Зарегистрироваться' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Имя пользователя')).toHaveValue('new-teacher');
    expect(screen.getByLabelText('Пароль')).toHaveValue('');
    expect(screen.getByLabelText('Пароль')).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent(/зарегистр/i);

    expect(registrationRequests).toHaveLength(1);
    expect(JSON.parse(registrationRequests[0] ?? '')).toEqual({
      username: 'new-teacher',
      email: 'new@example.test',
      password: 'Secret123',
    });
    expect(loginRequests).toEqual([]);
    expect(readSessionToken()).toBeNull();
  });

  it('attaches a duplicate username 400 to the username field', async () => {
    server.use(
      http.post(`${API}/auth/register`, () =>
        HttpResponse.json(
          businessError('USER_ALREADY_EXISTS', 'User already exists', 'username'),
          { status: 400 },
        ),
      ),
    );

    const user = await openRegistration();
    const dialog = await screen.findByRole('dialog');

    await user.type(within(dialog).getByLabelText('Имя пользователя'), 'taken-teacher');
    await user.type(within(dialog).getByLabelText('Электронная почта'), 'new@example.test');
    await user.type(within(dialog).getByLabelText('Пароль'), 'Secret123');
    await user.click(within(dialog).getByRole('button', { name: 'Зарегистрироваться' }));

    expect(await within(dialog).findByText('Пользователь с таким именем уже существует')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Имя пользователя')).toHaveAttribute('aria-invalid', 'true');
    expect(within(dialog).getByLabelText('Имя пользователя')).toHaveValue('taken-teacher');
  });

  it('attaches a duplicate email 400 to the email field', async () => {
    server.use(
      http.post(`${API}/auth/register`, () =>
        HttpResponse.json(
          businessError('EMAIL_ALREADY_EXISTS', 'Email already exists', 'email'),
          { status: 400 },
        ),
      ),
    );

    const user = await openRegistration();
    const dialog = await screen.findByRole('dialog');

    await user.type(within(dialog).getByLabelText('Имя пользователя'), 'new-teacher');
    await user.type(within(dialog).getByLabelText('Электронная почта'), 'taken@example.test');
    await user.type(within(dialog).getByLabelText('Пароль'), 'Secret123');
    await user.click(within(dialog).getByRole('button', { name: 'Зарегистрироваться' }));

    expect(await within(dialog).findByText('Эта электронная почта уже используется')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Электронная почта')).toHaveAttribute('aria-invalid', 'true');
  });

  it('maps registration validation 422 issues to their fields', async () => {
    server.use(
      http.post(`${API}/auth/register`, () =>
        HttpResponse.json(
          {
            detail: [
              { type: 'string_too_short', loc: ['body', 'username'], msg: 'Слишком короткое имя' },
              {
                type: 'value_error',
                loc: ['body', 'password'],
                msg: 'Пароль должен содержать заглавную букву и цифру',
              },
            ],
          },
          { status: 422 },
        ),
      ),
    );

    const user = await openRegistration();
    const dialog = await screen.findByRole('dialog');

    await user.type(within(dialog).getByLabelText('Имя пользователя'), 'new-teacher');
    await user.type(within(dialog).getByLabelText('Электронная почта'), 'new@example.test');
    await user.type(within(dialog).getByLabelText('Пароль'), 'Secret123');
    await user.click(within(dialog).getByRole('button', { name: 'Зарегистрироваться' }));

    expect(await within(dialog).findByText('Слишком короткое имя')).toBeInTheDocument();
    expect(
      within(dialog).getByText('Пароль должен содержать заглавную букву и цифру'),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Пароль')).toHaveAttribute('aria-invalid', 'true');
  });

  it('rejects a weak password locally without sending a request', async () => {
    const registrationRequests: string[] = [];

    server.use(
      http.post(`${API}/auth/register`, () => {
        registrationRequests.push('register');
        return HttpResponse.json({ id: 12, username: 'new-teacher', email: 'new@example.test' }, { status: 201 });
      }),
    );

    const user = await openRegistration();
    const dialog = await screen.findByRole('dialog');

    await user.type(within(dialog).getByLabelText('Имя пользователя'), 'new-teacher');
    await user.type(within(dialog).getByLabelText('Электронная почта'), 'new@example.test');
    await user.type(within(dialog).getByLabelText('Пароль'), 'weakpass');
    await user.click(within(dialog).getByRole('button', { name: 'Зарегистрироваться' }));

    expect(within(dialog).getByLabelText('Пароль')).toHaveAttribute('aria-invalid', 'true');
    expect(registrationRequests).toEqual([]);
  });
});
