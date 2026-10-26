import { Injectable } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { Transporter } from 'nodemailer';
import { JsonLogger } from '../common/logging/json-logger';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/**
 * Отправка писем в SMTP-sink (Mailpit в docker-compose, веб-интерфейс :8025).
 * Ошибка SMTP не роняет запрос: логируем и продолжаем — иначе сбой почтового
 * сервера ломал бы регистрацию и сброс пароля.
 */
@Injectable()
export class MailService {
  private readonly logger = new JsonLogger();
  private transporter: Transporter | null = null;

  private getTransport(): Transporter {
    if (!this.transporter) {
      this.transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST ?? 'localhost',
        port: Number(process.env.SMTP_PORT ?? 1025),
        secure: false,
        ignoreTLS: true,
        pool: true,
        maxConnections: 5,
      });
    }
    return this.transporter;
  }

  async send(message: MailMessage): Promise<void> {
    const from = process.env.SMTP_FROM ?? 'Taskflow <no-reply@taskflow.local>';
    try {
      await this.getTransport().sendMail({ from, ...message });
      this.logger.log(`Email sent to ${message.to}: ${message.subject}`, 'MailService');
    } catch (error) {
      this.logger.error(
        `Email delivery failed to ${message.to}: ${(error as Error).message}`,
        (error as Error).stack,
        'MailService',
      );
    }
  }

  async sendPasswordReset(to: string, name: string, link: string): Promise<void> {
    await this.send({
      to,
      subject: 'Reset your Taskflow password',
      text: `Hi ${name},\n\nReset your password: ${link}\n\nThis link expires in 60 minutes. If you did not request it, ignore this email.`,
      html: layout(
        'Reset your password',
        `<p>Hi ${escapeHtml(name)},</p>
         <p>We received a request to reset your Taskflow password.</p>
         <p><a class="btn" href="${link}">Reset password</a></p>
         <p class="muted">The link expires in 60 minutes. If you did not request it, ignore this email.</p>`,
      ),
    });
  }

  async sendInvitation(to: string, orgName: string, inviterName: string, link: string): Promise<void> {
    await this.send({
      to,
      subject: `${inviterName} invited you to ${orgName} on Taskflow`,
      text: `${inviterName} invited you to join ${orgName} on Taskflow.\n\nAccept: ${link}`,
      html: layout(
        `Join ${escapeHtml(orgName)}`,
        `<p><strong>${escapeHtml(inviterName)}</strong> invited you to join <strong>${escapeHtml(orgName)}</strong> on Taskflow.</p>
         <p><a class="btn" href="${link}">Accept invitation</a></p>
         <p class="muted">The invitation expires in 7 days.</p>`,
      ),
    });
  }

  async sendNotification(to: string, title: string, body: string, link?: string): Promise<void> {
    await this.send({
      to,
      subject: title,
      text: `${body}${link ? `\n\n${link}` : ''}`,
      html: layout(
        escapeHtml(title),
        `<p>${escapeHtml(body)}</p>${link ? `<p><a class="btn" href="${link}">Open in Taskflow</a></p>` : ''}`,
      ),
    });
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function layout(heading: string, content: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    body{font-family:Inter,Helvetica,Arial,sans-serif;background:#0f1115;color:#e5e7eb;padding:32px;margin:0}
    .card{max-width:520px;margin:0 auto;background:#171a21;border:1px solid #262b36;border-radius:12px;padding:28px}
    h1{font-size:20px;margin:0 0 16px}
    a{color:#818cf8}
    .btn{display:inline-block;background:#6366f1;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;margin:12px 0}
    .muted{color:#9ca3af;font-size:13px}
  </style></head><body><div class="card"><h1>${heading}</h1>${content}
  <p class="muted" style="margin-top:24px">Taskflow — task tracking for teams</p></div></body></html>`;
}
