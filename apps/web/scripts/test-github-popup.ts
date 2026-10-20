import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  completeGitHubPopup,
  GITHUB_CONNECTED_MESSAGE,
  isGitHubConnectedMessage,
  prepareGitHubPopup,
} from "../src/infrastructure/github/github-popup";

function fixture(t: TestContext) {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  const channels: FakeChannel[] = [];
  class FakeChannel {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    closed = false;
    constructor(readonly name: string) {
      channels.push(this);
    }
    postMessage(data: unknown) {
      for (const peer of channels) {
        if (peer !== this && peer.name === this.name && !peer.closed)
          queueMicrotask(() => {
            if (!peer.closed) peer.onmessage?.({ data });
          });
      }
    }
    close() {
      this.closed = true;
    }
  }
  const popup = { sessionStorage: storage, close: t.mock.fn() };
  const windowMock = {
    close: t.mock.fn(),
    setTimeout: () => 1,
    setInterval: () => 2,
    clearTimeout: () => {},
    clearInterval: () => {},
  };
  for (const [key, value] of Object.entries({
    window: windowMock,
    sessionStorage: storage,
    BroadcastChannel: FakeChannel,
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {
      value,
      writable: true,
      configurable: true,
    });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  return { popup, windowMock, storage, channels };
}

test("should return publication results to the main chat and close the authorization window", async (t) => {
  // Arrange
  const { popup, windowMock, storage, channels } = fixture(t);
  const received = t.mock.fn();
  const cleanup = prepareGitHubPopup(popup as unknown as Window, received);

  // Act
  const target = completeGitHubPopup(undefined, "cancelled");
  await new Promise<void>((resolve) => setImmediate(resolve));

  // Assert
  assert.equal(typeof target, "function");
  assert.equal(received.mock.callCount(), 1);
  assert.deepEqual(received.mock.calls[0]!.arguments, [
    { type: GITHUB_CONNECTED_MESSAGE, publication: "cancelled" },
  ]);
  assert.equal(popup.close.mock.callCount(), 1);
  assert.equal(windowMock.close.mock.callCount(), 1);
  assert.equal(storage.getItem("infrai:github-popup"), null);
  target?.();
  cleanup();
  assert.equal(
    channels.every((channel) => channel.closed),
    true,
  );
});

test("should accept a connection notification only once", (t) => {
  // Arrange
  const { popup, channels } = fixture(t);
  const received = t.mock.fn();
  const cleanup = prepareGitHubPopup(popup as unknown as Window, received);
  const event = {
    data: { type: GITHUB_CONNECTED_MESSAGE, account: "account" },
  };

  // Act
  channels[0]!.onmessage?.(event);
  channels[0]!.onmessage?.(event);

  // Assert
  assert.equal(received.mock.callCount(), 1);
  assert.deepEqual(received.mock.calls[0]!.arguments, [event.data]);
  cleanup();
});

test("should reject malformed popup notifications", () => {
  // Arrange
  const messages = [
    null,
    "connected",
    {},
    { type: "other" },
    { type: GITHUB_CONNECTED_MESSAGE, account: 123 },
    { type: GITHUB_CONNECTED_MESSAGE, publication: "unexpected" },
  ];

  // Act
  const target = messages.filter(isGitHubConnectedMessage);

  // Assert
  assert.deepEqual(target, []);
});

test("should never close a regular chat tab without a live popup marker", (t) => {
  // Arrange
  const { storage, windowMock, channels } = fixture(t);

  // Act
  const missing = completeGitHubPopup();
  storage.setItem(
    "infrai:github-popup",
    JSON.stringify({ channelName: "expired", expires: 0 }),
  );
  const expired = completeGitHubPopup();
  storage.setItem("infrai:github-popup", "invalid json");
  const malformed = completeGitHubPopup();

  // Assert
  assert.equal(missing, null);
  assert.equal(expired, null);
  assert.equal(malformed, null);
  assert.equal(windowMock.close.mock.callCount(), 0);
  assert.equal(channels.length, 0);
});
