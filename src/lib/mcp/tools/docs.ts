import { z } from 'zod';
import { defineTool } from '../define';
import * as docs from '../../services/docs';

const G = 'Confluence';

export const docsTools = [
  defineTool({
    name: 'docs_list_spaces',
    group: G,
    title: 'List Confluence-style spaces',
    description: 'List documentation spaces with key, name, description, page count and last update time.',
    readOnly: true,
    schema: z.object({}),
    handler: () => docs.listSpaces(),
  }),
  defineTool({
    name: 'docs_create_space',
    group: G,
    title: 'Create a space',
    description: 'Create a documentation space. Key must be 2-15 uppercase letters/digits starting with a letter.',
    schema: z.object({ key: z.string(), name: z.string(), description: z.string().optional(), color: z.string().optional() }),
    handler: (a) => docs.createSpace(a),
  }),
  defineTool({
    name: 'docs_list_pages',
    group: G,
    title: 'List or search pages',
    description: 'List pages, optionally filtered by space key, parent page, status (current/draft/archived) or text. Returns metadata and an excerpt, not the full body.',
    readOnly: true,
    schema: z.object({
      space: z.string().optional().describe('Space key, e.g. "ENG"'),
      parentId: z.number().int().optional().describe('Only list child pages of this page id'),
      q: z.string().optional().describe('Text filter on title and body'),
      status: z.enum(['current', 'draft', 'archived']).optional(),
      limit: z.number().int().min(1).max(300).optional(),
    }),
    handler: (a) => docs.listPages(a),
  }),
  defineTool({
    name: 'docs_get_page',
    group: G,
    title: 'Get a page with comments and versions',
    description: 'Get the full page content (Markdown), space info, child pages, comments and version history.',
    readOnly: true,
    schema: z.object({ pageId: z.number().int() }),
    handler: (a) => docs.getPage(a.pageId),
  }),
  defineTool({
    name: 'docs_create_page',
    group: G,
    title: 'Create a page',
    description: 'Create a documentation page in a space, optionally as a child of another page. Content is Markdown text.',
    schema: z.object({
      space: z.string().describe('Space key, e.g. "ENG"'),
      title: z.string().min(1),
      body: z.string().describe('Page content (Markdown)'),
      parentId: z.number().int().nullable().optional(),
      author: z.string().optional(),
      status: z.enum(['current', 'draft', 'archived']).optional(),
    }),
    handler: (a) => docs.createPage(a),
  }),
  defineTool({
    name: 'docs_update_page',
    group: G,
    title: 'Update a page (new version)',
    description: 'Update a page\'s title, body and/or status. Each update increments the version and keeps the previous version in history.',
    schema: z.object({ pageId: z.number().int(), title: z.string().optional(), body: z.string().optional(), status: z.enum(['current', 'draft', 'archived']).optional(), actor: z.string().optional(), comment: z.string().optional() }),
    handler: (a) => {
      const { pageId, ...patch } = a;
      return docs.updatePage(pageId, patch);
    },
  }),
  defineTool({
    name: 'docs_delete_page',
    group: G,
    title: 'Delete a page',
    description: 'Permanently delete a page and its comments and versions.',
    destructive: true,
    schema: z.object({ pageId: z.number().int() }),
    handler: (a) => docs.deletePage(a.pageId),
  }),
  defineTool({
    name: 'docs_add_comment',
    group: G,
    title: 'Comment on a page',
    description: 'Add a comment to a documentation page.',
    schema: z.object({ pageId: z.number().int(), body: z.string().min(1), author: z.string().optional() }),
    handler: (a) => docs.addPageComment(a.pageId, a.body, a.author),
  }),
  defineTool({
    name: 'docs_list_versions',
    group: G,
    title: 'List page versions',
    description: 'List all versions of a page (newest first).',
    readOnly: true,
    schema: z.object({ pageId: z.number().int() }),
    handler: (a) => docs.listPageVersions(a.pageId),
  }),
  defineTool({
    name: 'docs_get_version',
    group: G,
    title: 'Get a specific page version',
    description: 'Get the title and body of a specific version of a page.',
    readOnly: true,
    schema: z.object({ pageId: z.number().int(), version: z.number().int().min(1) }),
    handler: (a) => docs.getPageVersion(a.pageId, a.version),
  }),
  defineTool({
    name: 'docs_search_pages',
    group: G,
    title: 'Search documentation pages',
    description: 'Search pages by title and body text. Returns metadata with an excerpt.',
    readOnly: true,
    schema: z.object({ query: z.string().min(1), limit: z.number().int().min(1).max(100).optional() }),
    handler: (a) => docs.searchPages({ q: a.query, limit: a.limit }),
  }),
];
