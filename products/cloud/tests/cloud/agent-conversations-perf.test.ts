import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { Database } from '../../src/db/client.ts';
import { createPgConversationStores, jsonbText, sanitizeJsonbEscapes } from '../../src/services/agent-conversations.ts';

describe('OPEND-6708: PostgreSQL conversation summary listing and single-pass JSONB escaping', () => {
  it('sanitizeJsonbEscapes and jsonbText drop U+0000, replace unpaired surrogates, and keep escaped backslashes intact', () => {
    const halfEmoji = '😀'.slice(0, 1);
    const sample = {
      nul: `a\u0000b`,
      surrogate: `x${halfEmoji}y`,
      literalEscape: 'keep \\u0000 and \\ud83d',
      evenBackslashes: `\\\\\u0000`,
    };
    const serialized = jsonbText(sample);
    assert.equal(serialized, sanitizeJsonbEscapes(JSON.stringify(sample)));
    const parsed = JSON.parse(serialized) as typeof sample;
    assert.equal(parsed.nul, 'ab');
    assert.equal(parsed.surrogate, 'x\ufffdy');
    assert.equal(parsed.literalEscape, 'keep \\u0000 and \\ud83d');
    assert.equal(parsed.evenBackslashes, '\\\\');
  });

  it('PgConversationStores.listForSummary() compiles a SQL predicate excluding tool and reasoning rows', async () => {
    const capturedWheres: SQL[] = [];
    const responses: unknown[][] = [
      [{ chatId: 'chat-1', version: 2, data: { title: 'Game', state: 'idle', artifacts: [], createdAt: 1, updatedAt: 2 } }],
      [
        { chatId: 'chat-1', data: { id: 'u1', role: 'user', text: 'hi' } },
        { chatId: 'chat-1', data: { id: 'a1', role: 'assistant', text: 'hello' } },
      ],
    ];
    const fakeDb = {
      select() {
        const chain: Record<string, unknown> = {
          from: () => chain,
          where: (condition: SQL) => {
            capturedWheres.push(condition);
            return chain;
          },
          orderBy: () => chain,
          then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) =>
            Promise.resolve(responses.shift() ?? []).then(ok, err),
        };
        return chain;
      },
    } as unknown as Database;

    const store = createPgConversationStores(fakeDb).forOwner({ workspaceId: 'ws-1', userId: 'u-1' });
    const result = await store.chats.listForSummary!();
    assert.equal(result.length, 1);
    assert.deepEqual(result[0].chat.messages.map(m => m.id), ['u1', 'a1']);
    assert.equal(capturedWheres.length, 2);
    const dialect = new PgDialect();
    const messageWhereSql = dialect.sqlToQuery(capturedWheres[1]).sql;
    assert.match(messageWhereSql, /COALESCE\(.*->>'role',\s*''\)\s+NOT IN\s*\('tool',\s*'reasoning'\)/i);
  });

  it('PgConversationStores.uploads.listByChat() scopes by owner and case-insensitive chatId with limit 200 (OPEND-6386)', async () => {
    const capturedWheres: SQL[] = [];
    let capturedLimit: number | undefined;
    const fakeDb = {
      select() {
        const chain: Record<string, unknown> = {
          from: () => chain,
          where: (condition: SQL) => {
            capturedWheres.push(condition);
            return chain;
          },
          orderBy: () => chain,
          limit: (n: number) => {
            capturedLimit = n;
            return chain;
          },
          then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) =>
            Promise.resolve([
              { data: { id: 'u-a', name: 'color.json', relativePath: 'a/color.json', chatId: 'chat-1' } },
              { data: { id: 'u-b', name: 'color.json', relativePath: 'b/color.json', chatId: 'chat-1' } },
            ]).then(ok, err),
        };
        return chain;
      },
    } as unknown as Database;

    const store = createPgConversationStores(fakeDb).forOwner({ workspaceId: 'ws-1', userId: 'u-1' });
    const uploads = await store.uploads.listByChat!('CHAT-1');
    assert.deepEqual(uploads.map(item => item.relativePath), ['a/color.json', 'b/color.json']);
    assert.equal(capturedLimit, 200);
    assert.equal(capturedWheres.length, 1);
    const dialect = new PgDialect();
    const { sql: whereSql, params } = dialect.sqlToQuery(capturedWheres[0]);
    assert.match(whereSql, /workspace_id/i);
    assert.match(whereSql, /user_id/i);
    assert.match(whereSql, /lower\(.*->>'chatId'\)\s*=\s*lower\(/i);
    assert.deepEqual(params, ['ws-1', 'u-1', 'CHAT-1']);
  });
});
