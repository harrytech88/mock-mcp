import type { Metadata } from 'next';
import './globals.css';
import { AuthProvider } from '@/components/AuthProvider';
import { UserProvider } from '@/components/UserProvider';
import { ToastProvider } from '@/components/ui';
import { AppShell } from '@/components/AppShell';

export const metadata: Metadata = {
  title: { default: 'Acme Enterprise Mock Suite', template: '%s · Acme Mock Suite' },
  description: 'Mock enterprise systems — Mail, Jira, SharePoint, Calendar & Teams, Slack, Confluence, ServiceNow, Workday, Salesforce and Okta — with UI, REST API and an MCP server for AI agents.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AuthProvider>
          <UserProvider>
            <ToastProvider>
              <AppShell>{children}</AppShell>
            </ToastProvider>
          </UserProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
