import { z } from 'zod';
import { defineTool } from '../define';
import * as chat from '../../services/chat';

const G = 'Slack';
const channel = z.string().describe('Channel name (with or without "#") or numeric channel id');
const email = z.string().optional().describe('User email (defaults to the acting user)');

export const chatTools = [
  defineTool({
    name: 'chat_list_channels',
    group: G,
    title: 'List Slack-style channels',
    description: 'List chat channels with topic, purpose, member count, message count and last activity. Set includeDms=true to also include the user\'s direct message conversations.',
    readOnly: true,
    schema: z.object({ email, includeDms: z.boolean().optional() }),
    handler: (a) => chat.listChannels({ email: a.email, includeDms: a.includeDms }),
  }),
  defineTool({
    name: 'chat_list_members',
    group: G,
    title: 'List channel members',
    description: 'List the members of a channel with name, job title and email.',
    readOnly: true,
    schema: z.object({ channel }),
    handler: (a) => chat.listMembers(a.channel),
  }),
  defineTool({
    name: 'chat_list_messages',
    group: G,
    title: 'Read channel messages',
    description: 'Read recent top-level messages in a channel (oldest → newest) with reply counts. Use beforeId to page backwards. Use chat_get_thread to read the replies of a message.',
    readOnly: true,
    schema: z.object({ channel, limit: z.number().int().min(1).max(100).optional(), beforeId: z.number().int().optional() }),
    handler: (a) => chat.listMessages({ channel: a.channel, limit: a.limit, beforeId: a.beforeId }),
  }),
  defineTool({
    name: 'chat_get_thread',
    group: G,
    title: 'Read a message thread',
    description: 'Get a message and all of its threaded replies.',
    readOnly: true,
    schema: z.object({ messageId: z.number().int() }),
    handler: (a) => chat.getThread(a.messageId),
  }),
  defineTool({
    name: 'chat_post_message',
    group: G,
    title: 'Post a message to a channel',
    description: 'Post a message to a channel as the acting user (or the given author). Pass parentId to post a threaded reply. The author is automatically added as a channel member.',
    schema: z.object({ channel, body: z.string().min(1), author: z.string().optional(), parentId: z.number().int().optional().describe('Message id to reply to in a thread') }),
    handler: (a) => chat.postMessage({ channel: a.channel, body: a.body, author: a.author, parentId: a.parentId }),
  }),
  defineTool({
    name: 'chat_create_channel',
    group: G,
    title: 'Create a channel',
    description: 'Create a public or private channel and add the creator plus any listed members.',
    schema: z.object({ name: z.string(), topic: z.string().optional(), purpose: z.string().optional(), isPrivate: z.boolean().optional(), createdBy: z.string().optional(), members: z.array(z.string()).optional() }),
    handler: (a) => chat.createChannel(a),
  }),
  defineTool({
    name: 'chat_join_channel',
    group: G,
    title: 'Join a channel',
    description: 'Add the acting user (or given email) to a channel.',
    schema: z.object({ channel, email }),
    handler: (a) => chat.joinChannel(a.channel, a.email),
  }),
  defineTool({
    name: 'chat_leave_channel',
    group: G,
    title: 'Leave a channel',
    description: 'Remove the acting user (or given email) from a channel.',
    schema: z.object({ channel, email }),
    handler: (a) => chat.leaveChannel(a.channel, a.email),
  }),
  defineTool({
    name: 'chat_send_dm',
    group: G,
    title: 'Send a direct message',
    description: 'Send a direct message from the acting user (or `from`) to a directory user. The DM conversation is created on first use.',
    schema: z.object({ from: z.string().optional(), to: z.string().describe('Recipient email'), body: z.string().min(1) }),
    handler: (a) => chat.sendDm({ from: a.from, to: a.to, body: a.body }),
  }),
  defineTool({
    name: 'chat_list_dms',
    group: G,
    title: 'List direct message conversations',
    description: 'List the user\'s DM conversations with the other person and the latest message.',
    readOnly: true,
    schema: z.object({ email }),
    handler: (a) => chat.listDms(a.email),
  }),
  defineTool({
    name: 'chat_search_messages',
    group: G,
    title: 'Search chat messages',
    description: 'Search messages by text across all channels or within one channel.',
    readOnly: true,
    schema: z.object({ query: z.string().min(1), channel: channel.optional(), limit: z.number().int().min(1).max(100).optional() }),
    handler: (a) => chat.searchMessages({ q: a.query, channel: a.channel, limit: a.limit }),
  }),
];
