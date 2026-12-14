import { useEffect, useRef } from 'react';

import { StatusNotice } from '../components/StatusNotice';
import { useAppDispatch, useAppSelector } from '../hooks';
import { useGetMeQuery } from '../redux/api';
import { selectSessionToken } from '../redux/selectors';
import { sessionVerified } from '../redux/slices/authSlice';
import { readSessionEpoch } from '../utils/sessionToken';

/**
 * A token restored from tab storage is unverified. The account is checked with
 * `get_me` before any protected screen renders, and a transient failure offers a
 * retry instead of claiming the stored credentials are wrong: only a protected
 * `401` ends the session (handled at the transport boundary).
 */
export function SessionVerification() {
  const dispatch = useAppDispatch();
  const token = useAppSelector(selectSessionToken);
  const { data, isError, refetch } = useGetMeQuery();
  const sessionEpoch = useRef(readSessionEpoch());

  useEffect(() => {
    if (!data || !token) {
      return;
    }

    // A response that outlived its session must not authenticate another one.
    if (readSessionEpoch() !== sessionEpoch.current) {
      return;
    }

    dispatch(sessionVerified({ token, user: data }));
  }, [data, token, dispatch]);

  return (
    <main data-testid="session-verification">
      {isError ? (
        <StatusNotice
          tone="error"
          title="Не удалось проверить сессию"
          onRetry={() => {
            void refetch();
          }}
        >
          Проверьте подключение и повторите попытку. Данные аккаунта пока не загружены.
        </StatusNotice>
      ) : (
        <StatusNotice title="Проверяем сессию">Загружаем данные аккаунта.</StatusNotice>
      )}
    </main>
  );
}
