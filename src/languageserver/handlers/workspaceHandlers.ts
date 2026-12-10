/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Red Hat, Inc. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type {
  ExecuteCommandParams,
  Connection,
  TextDocumentContentParams,
  TextDocumentContentResult,
} from 'vscode-languageserver';
import { ErrorCodes, ResponseError } from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import type { CommandExecutor } from '../commandExecutor.js';
import { JSON_SCHEMA_CONTENT_SCHEME } from '../../languageservice/services/yamlCommands.js';
import type { SchemaRequestService } from '../../languageservice/yamlLanguageService.js';

export class WorkspaceHandlers {
  constructor(
    private readonly connection: Connection,
    private readonly commandExecutor: CommandExecutor,
    private readonly schemaRequestService?: SchemaRequestService
  ) {}

  registerHandlers(): void {
    this.connection.onExecuteCommand((params) => this.executeCommand(params));
    if (this.schemaRequestService) {
      this.connection.workspace.textDocumentContent.on((params) => this.textDocumentContent(params));
    }
  }

  /**
   * Returns the content of a schema opened by the JumpToSchema command, so that clients which support
   * `workspace/textDocumentContent` can show `json-schema:` documents without their own content provider.
   */
  async textDocumentContent(params: TextDocumentContentParams): Promise<TextDocumentContentResult> {
    const uri = URI.parse(params.uri);
    // JumpToSchema keeps the schema's own URI in the fragment
    const schemaUri = uri.scheme === JSON_SCHEMA_CONTENT_SCHEME ? uri.fragment : '';
    if (!schemaUri) {
      throw new ResponseError(ErrorCodes.InvalidParams, `Cannot load content for '${params.uri}'`);
    }
    let text: string;
    try {
      text = await this.schemaRequestService(schemaUri);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new ResponseError(ErrorCodes.InternalError, `Unable to load schema from '${schemaUri}': ${reason}`);
    }
    return { text: prettifyJson(text) };
  }

  private executeCommand(params: ExecuteCommandParams): void {
    return this.commandExecutor.executeCommand(params);
  }
}

/**
 * Pretty-prints a schema that was served as one line of JSON, so that it is readable. Anything else is left as is.
 */
function prettifyJson(text: string): string {
  if (text.includes('\n')) {
    return text;
  }
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}
