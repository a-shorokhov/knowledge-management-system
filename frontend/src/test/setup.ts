import '@testing-library/jest-dom/vitest';

import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import {
  fetch as nodeFetch,
  FormData as NodeFormData,
  Headers as NodeHeaders,
  Request as NodeRequest,
  Response as NodeResponse,
} from 'undici';

import { userEvent as testingUserEvent } from '@testing-library/user-event';
import { act, cleanup, configure, getConfig } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, vi } from 'vitest';

import { server } from './server';

// jsdom 31 Blob bytes are not readable by Vitest 5's fetch/Request compat shim,
// which breaks real multipart FormData transport tests. Use Node's Blob/File,
// FormData and fetch implementations for the test environment.
const JsdomFormData = globalThis.FormData;

/**
 * Browser code constructs no-argument FormData; React's form-action plumbing
 * constructs `new FormData(form)`. Keep the native Node FormData for transport
 * while delegating form-element construction to jsdom.
 */
function CompatFormData(form?: HTMLFormElement, submitter?: HTMLElement | null): FormData {
  if (typeof HTMLFormElement !== 'undefined' && form instanceof HTMLFormElement) {
    return new JsdomFormData(form, submitter ?? undefined) as unknown as FormData;
  }

  return new NodeFormData() as unknown as FormData;
}

CompatFormData.prototype = NodeFormData.prototype;

Object.assign(globalThis, {
  Blob: NodeBlob,
  File: NodeFile,
  fetch: nodeFetch,
  FormData: CompatFormData as unknown as typeof FormData,
  Headers: NodeHeaders,
  Request: NodeRequest,
  Response: NodeResponse,
});

// Keep jsdom's internal compatibility detector from mistaking the Node Blob and
// FormData for jsdom instances.
const jsdomWindow = (globalThis as unknown as { jsdom?: { window: Record<string, unknown> } }).jsdom?.window;

if (jsdomWindow) {
  jsdomWindow.Blob = class JsdomBlobSentinel {};
  jsdomWindow.FormData = class JsdomFormDataSentinel {};
  jsdomWindow.File = class JsdomFileSentinel {};
}

// user-event 14.6 parses an empty typed string as an invalid key descriptor;
// typing no characters after `clear()` is a no-op. Keep user-event semantics.
const baseSetup = testingUserEvent.setup.bind(testingUserEvent);
const mutableUserEvent = testingUserEvent as unknown as {
  setup: typeof testingUserEvent.setup;
};

mutableUserEvent.setup = ((options?: Parameters<typeof baseSetup>[0]) => {
  const user = baseSetup(options);
  const baseType = user.type.bind(user);
  const mutableUser = user as unknown as { type: typeof user.type };

  mutableUser.type = ((element: Element, text: string, typeOptions?: Parameters<typeof baseType>[2]) => {
    if (text === '') {
      return Promise.resolve();
    }

    return baseType(element, text, typeOptions);
  }) as typeof user.type;

  return user;
}) as typeof testingUserEvent.setup;

// Wait for a couple of event-loop turns after RTL's query wrapper so deferred
// MSW/RTK Query updates are rendered before the caller continues.
const baseAsyncWrapper = getConfig().asyncWrapper;

configure({
  asyncWrapper: async (callback) => {
    const result = await baseAsyncWrapper(callback);
    await act(async () => {
      await new Promise<void>((resolve) => {
        queueMicrotask(resolve);
      });
    });
    return result;
  },
});

beforeAll(() => {
  // Any request the test did not declare is a failure, not a silent 404.
  server.listen({ onUnhandledFrame: 'error' });
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  sessionStorage.clear();
  localStorage.clear();
  vi.clearAllTimers();
});

afterAll(() => {
  server.close();
});
