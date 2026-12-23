import { z } from 'zod';
import { defineTool } from '../define';
import * as mail from '../../services/mail';

const G = 'Mail';
const mailbox = z.string().optional().describe('Mailbox owner email (defaults to the acting user)');
const folder = z.enum(['inbox', 'sent', 'drafts', 'archive', 'trash', 'spam']);
const attachment = z.object({
  name: z.string().describe('File name, e.g. "report.pdf"'),
  size: z.number().optional().describe('Size in bytes'),
  contentType: z.string().optional(),
  fileId: z.number().int().optional().describe('Optional SharePoint item id if the attachment is a mock file'),
});

export const mailTools = [
  defineTool({
    name: 'mail_list_folders',
    group: G,
    title: 'List mail folders with counts',
    description: 'List the mailbox folders (inbox, sent, drafts, archive, trash, spam) with total and unread counts.',
    readOnly: true,
    schema: z.object({ mailbox }),
    handler: (a) => mail.listFolders(a.mailbox),
  }),
  defineTool({
    name: 'mail_list_messages',
    group: G,
    title: 'List or search emails in a folder',
    description: 'List messages in a mail folder, newest first. Use q to search subject, body, sender and recipients. Returns summaries with a preview; call mail_get_message for the full body.',
    readOnly: true,
    schema: z.object({
      mailbox,
      folder: folder.optional().describe('Folder to list (default inbox)'),
      q: z.string().optional().describe('Search text matched against subject, body, sender and recipients'),
      unread: z.boolean().optional().describe('Only unread messages when true'),
      starred: z.boolean().optional().describe('Only starred messages when true'),
      limit: z.number().int().min(1).max(100).optional(),
      offset: z.number().int().min(0).optional(),
    }),
    handler: (a) => mail.listMessages(a),
  }),
  defineTool({
    name: 'mail_get_message',
    group: G,
    title: 'Read a full email and its thread',
    description: 'Get the full body, attachments and thread history of an email in the given mailbox.',
    readOnly: true,
    schema: z.object({ id: z.number().int().describe('Email id'), mailbox }),
    handler: (a) => mail.getMessage(a.id, a.mailbox),
  }),
  defineTool({
    name: 'mail_send_email',
    group: G,
    title: 'Send an email',
    description: 'Send an email from the acting user (or `from`). A copy is stored in the sender\'s Sent folder and delivered to each recipient\'s Inbox (To, Cc, Bcc). Recipients do not have to be directory users, but must be valid email addresses.',
    schema: z.object({
      from: z.string().optional().describe('Sender email (defaults to the acting user)'),
      to: z.array(z.string()).min(1).describe('Primary recipients'),
      cc: z.array(z.string()).optional(),
      bcc: z.array(z.string()).optional(),
      subject: z.string().describe('Subject line'),
      body: z.string().describe('Plain-text body'),
      importance: z.enum(['low', 'normal', 'high']).optional(),
      attachments: z.array(attachment).optional(),
    }),
    handler: (a) => mail.sendEmail(a),
  }),
  defineTool({
    name: 'mail_reply_email',
    group: G,
    title: 'Reply to an email',
    description: 'Reply to an email in a mailbox. The reply is sent from the mailbox owner, keeps the same thread, and prefixes the subject with "Re:". Set replyAll=true to also include the original To/Cc recipients (excluding the replier).',
    schema: z.object({
      id: z.number().int().describe('Id of the email being replied to'),
      mailbox,
      body: z.string().min(1).describe('Reply body'),
      replyAll: z.boolean().optional().describe('Reply to all original recipients'),
    }),
    handler: (a) => mail.replyToEmail({ id: a.id, mailbox: a.mailbox, body: a.body, replyAll: a.replyAll }),
  }),
  defineTool({
    name: 'mail_save_draft',
    group: G,
    title: 'Create or update a draft',
    description: 'Save an email as a draft in the mailbox\'s Drafts folder. Pass draftId to update an existing draft; omit it to create a new draft. Send it later with mail_send_draft.',
    schema: z.object({
      mailbox,
      draftId: z.number().int().optional().describe('Existing draft id to update'),
      to: z.array(z.string()).optional(),
      cc: z.array(z.string()).optional(),
      bcc: z.array(z.string()).optional(),
      subject: z.string().optional(),
      body: z.string().optional(),
      importance: z.enum(['low', 'normal', 'high']).optional(),
      attachments: z.array(attachment).optional(),
    }),
    handler: (a) => mail.saveDraft({ ...a, from: a.mailbox }),
  }),
  defineTool({
    name: 'mail_send_draft',
    group: G,
    title: 'Send an existing draft',
    description: 'Send a draft from the Drafts folder. The draft is removed and replaced by a Sent copy plus Inbox copies for recipients.',
    schema: z.object({ id: z.number().int().describe('Draft email id'), mailbox }),
    handler: (a) => mail.sendDraft(a.id, a.mailbox),
  }),
  defineTool({
    name: 'mail_move_message',
    group: G,
    title: 'Move an email to another folder',
    description: 'Move an email to inbox, archive, trash or spam.',
    schema: z.object({ id: z.number().int(), mailbox, folder: z.enum(['inbox', 'archive', 'trash', 'spam']).describe('Destination folder') }),
    handler: (a) => mail.moveMessage(a.id, a.mailbox, a.folder),
  }),
  defineTool({
    name: 'mail_set_message_flags',
    group: G,
    title: 'Mark read/unread or star/unstar',
    description: 'Update the read and/or starred flags of an email.',
    schema: z.object({ id: z.number().int(), mailbox, isRead: z.boolean().optional(), isStarred: z.boolean().optional() }),
    handler: (a) => mail.updateMessage(a.id, a.mailbox, { isRead: a.isRead, isStarred: a.isStarred }),
  }),
  defineTool({
    name: 'mail_delete_message',
    group: G,
    title: 'Delete an email',
    description: 'Move an email to Trash. If it is already in Trash, or permanent=true, it is deleted irreversibly.',
    destructive: true,
    schema: z.object({ id: z.number().int(), mailbox, permanent: z.boolean().optional().describe('Permanently delete instead of moving to Trash') }),
    handler: (a) => mail.deleteMessage(a.id, a.mailbox, a.permanent),
  }),
];
