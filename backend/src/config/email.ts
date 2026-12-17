import nodemailer, { Transporter } from 'nodemailer';

class EmailService {
  private static instance: EmailService;
  private transporter: Transporter;

  private constructor() {
    this.transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: parseInt(process.env.SMTP_PORT || '587', 10),
      secure: parseInt(process.env.SMTP_PORT || '587', 10) === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });
  }

  public static getInstance(): EmailService {
    if (!EmailService.instance) {
      EmailService.instance = new EmailService();
    }
    return EmailService.instance;
  }

  public async sendEmail(options: {
    to: string;
    subject: string;
    html: string;
    text?: string;
  }): Promise<void> {
    const mailOptions = {
      from: `"${process.env.SMTP_FROM_NAME}" <${process.env.SMTP_FROM_EMAIL}>`,
      to: options.to,
      subject: options.subject,
      html: options.html,
      text: options.text,
    };

    try {
      const info = await this.transporter.sendMail(mailOptions);
      console.log(`📧 Email sent: ${info.messageId}`);
    } catch (error) {
      // Nodemailer errors can include recipient/transport details. Keep logs to safe
      // machine-readable diagnostics; never log the message, request, OTP, or credentials.
      const diagnostic = error as { code?: unknown; command?: unknown; responseCode?: unknown };
      const safeString = (value: unknown) =>
        typeof value === 'string' && /^[A-Z0-9_-]{1,40}$/i.test(value) ? value : undefined;
      const safeNumber = (value: unknown) =>
        typeof value === 'number' && Number.isInteger(value) ? value : undefined;
      console.error('❌ Email send failed (sensitive details redacted).', {
        code: safeString(diagnostic?.code),
        command: safeString(diagnostic?.command),
        responseCode: safeNumber(diagnostic?.responseCode),
      });
      throw error;
    }
  }

  public async verifyConnection(): Promise<boolean> {
    try {
      await this.transporter.verify();
      console.log('✅ Email service ready');
      return true;
    } catch (error) {
      console.error('❌ Email service error:', error);
      return false;
    }
  }
}

export default EmailService.getInstance();
