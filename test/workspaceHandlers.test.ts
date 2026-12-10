/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Red Hat, Inc. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import type { Connection } from 'vscode-languageserver';
import { ErrorCodes, ResponseError } from 'vscode-languageserver';
import { createConnection as createServerConnection } from 'vscode-languageserver/node';
import { URI } from 'vscode-uri';
import { WorkspaceHandlers } from '../src/languageserver/handlers/workspaceHandlers.js';
import { commandExecutor } from '../src/languageserver/commandExecutor.js';
import { JSON_SCHEMA_CONTENT_SCHEME } from '../src/languageservice/services/yamlCommands.js';
import type { SchemaRequestService } from '../src/languageservice/yamlLanguageService.js';
import { YAMLServerInit } from '../src/yamlServerInit.js';
import { SettingsState } from '../src/yamlSettings.js';
import { workspaceContext } from '../src/languageservice/services/schemaRequestHandler.js';
import { TestTelemetry } from './utils/testsTypes.js';

const SCHEMA_URL = 'https://schema.example/schemas/my-schema.json';

/** The URI that the JumpToSchema command opens for SCHEMA_URL. */
const jumpUri = (schemaUri: string): string => {
  const origUri = URI.parse(schemaUri);
  return URI.from({
    scheme: JSON_SCHEMA_CONTENT_SCHEME,
    authority: origUri.authority,
    path: origUri.path,
    fragment: schemaUri,
  }).toString();
};

function createConnection(): { connection: Connection; onTextDocumentContent: ReturnType<typeof mock.fn> } {
  const onTextDocumentContent = mock.fn();
  const connection = {
    onExecuteCommand: mock.fn(),
    workspace: { textDocumentContent: { on: onTextDocumentContent } },
  } as unknown as Connection;
  return { connection, onTextDocumentContent };
}

describe('Workspace Handlers', () => {
  describe('workspace/textDocumentContent', () => {
    it('registers a handler when a schema request service is available', () => {
      const { connection, onTextDocumentContent } = createConnection();
      new WorkspaceHandlers(connection, commandExecutor, async () => '{}').registerHandlers();
      assert.equal(onTextDocumentContent.mock.callCount(), 1);
    });

    it('does not register a handler without a schema request service', () => {
      const { connection, onTextDocumentContent } = createConnection();
      new WorkspaceHandlers(connection, commandExecutor).registerHandlers();
      assert.equal(onTextDocumentContent.mock.callCount(), 0);
    });

    it('returns the content of the schema in the URI fragment', async () => {
      const schemaRequestService = mock.fn<SchemaRequestService>(async () => '{\n  "type": "object"\n}');
      const handlers = new WorkspaceHandlers(createConnection().connection, commandExecutor, schemaRequestService);

      const result = await handlers.textDocumentContent({ uri: jumpUri(SCHEMA_URL) });

      assert.deepEqual(result, { text: '{\n  "type": "object"\n}' });
      assert.deepEqual(schemaRequestService.mock.calls[0].arguments, [SCHEMA_URL]);
    });

    it('pretty-prints a schema served as one line of JSON', async () => {
      const handlers = new WorkspaceHandlers(createConnection().connection, commandExecutor, async () => '{"type":"object"}');

      const result = await handlers.textDocumentContent({ uri: jumpUri(SCHEMA_URL) });

      assert.equal(result.text, '{\n  "type": "object"\n}');
    });

    it('leaves a one-line schema that is not JSON as is', async () => {
      const handlers = new WorkspaceHandlers(createConnection().connection, commandExecutor, async () => 'type: object');

      const result = await handlers.textDocumentContent({ uri: jumpUri('https://schema.example/schema.yaml') });

      assert.equal(result.text, 'type: object');
    });

    it('rejects URIs that do not carry a schema URI', async () => {
      const schemaRequestService = mock.fn<SchemaRequestService>(async () => '{}');
      const handlers = new WorkspaceHandlers(createConnection().connection, commandExecutor, schemaRequestService);

      for (const uri of ['json-schema://schema.example/schemas/my-schema.json', `file:///my-schema.json#${SCHEMA_URL}`]) {
        await assert.rejects(handlers.textDocumentContent({ uri }), (error: ResponseError<void>) => {
          assert.ok(error instanceof ResponseError);
          assert.equal(error.code, ErrorCodes.InvalidParams);
          return true;
        });
      }
      assert.equal(schemaRequestService.mock.callCount(), 0);
    });

    it('reports a schema that cannot be loaded', async () => {
      const handlers = new WorkspaceHandlers(createConnection().connection, commandExecutor, () =>
        Promise.reject('Request vscode/content failed with message: not found')
      );

      await assert.rejects(handlers.textDocumentContent({ uri: jumpUri(SCHEMA_URL) }), (error: ResponseError<void>) => {
        assert.ok(error instanceof ResponseError);
        assert.match(
          error.message,
          /Unable to load schema from 'https:\/\/schema\.example\/schemas\/my-schema\.json': .*not found/
        );
        return true;
      });
    });

    it('is advertised for the json-schema scheme', async () => {
      process.argv.push('--node-ipc');
      const connection = createServerConnection();
      const serverInit = new YAMLServerInit(
        connection,
        new SettingsState(),
        workspaceContext,
        async () => '{}',
        new TestTelemetry(connection)
      );

      const result = await serverInit.connectionInitialized({
        processId: null,
        capabilities: {},
        rootUri: null,
        workspaceFolders: null,
      });

      assert.deepEqual(result.capabilities.workspace?.textDocumentContent, { schemes: [JSON_SCHEMA_CONTENT_SCHEME] });
    });
  });
});
