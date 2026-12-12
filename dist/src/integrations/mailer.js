import { isIP } from 'node:net';
import nodemailer from 'nodemailer';
import { z } from 'zod';
const emailAddress = z.email();
const smtpSettings = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASSWORD', 'EMAIL_FROM'];
export function createMailer(env = process.env) {
    if (!smtpSettings.some(key => env[key]?.trim()))
        return undefined;
    const host = env.SMTP_HOST?.trim();
    const user = env.SMTP_USER?.trim();
    const password = env.SMTP_PASSWORD;
    if (!host || !user || !password?.trim()) {
        throw new Error('SMTP_HOST, SMTP_USER and SMTP_PASSWORD are required when SMTP is configured.');
    }
    if (!isIP(host) && !/^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/i.test(host)) {
        throw new Error('SMTP_HOST must be a hostname or IP address.');
    }
    const secureSetting = env.SMTP_SECURE?.trim();
    if (secureSetting && secureSetting !== 'true' && secureSetting !== 'false') {
        throw new Error('SMTP_SECURE must be true or false.');
    }
    const secure = secureSetting === 'true';
    const portSetting = env.SMTP_PORT?.trim();
    const port = portSetting ? Number(portSetting) : secure ? 465 : 587;
    if ((portSetting && !/^\d+$/.test(portSetting)) || !Number.isInteger(port) || port < 1 || port > 65_535) {
        throw new Error('SMTP_PORT must be an integer from 1 to 65535.');
    }
    const from = env.EMAIL_FROM?.trim() || 'shop@comfortskinbd.com';
    if (!emailAddress.safeParse(from).success)
        throw new Error('EMAIL_FROM must be a single email address.');
    const transport = nodemailer.createTransport({
        host, port, secure,
        requireTLS: !secure,
        auth: { user, pass: password },
        tls: { rejectUnauthorized: true },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
        dnsTimeout: 5_000,
    });
    return {
        async send({ to, subject, text }) {
            if (!emailAddress.safeParse(to).success)
                throw new Error('A valid recipient email address is required.');
            try {
                await transport.sendMail({ from, to, subject, text });
            }
            catch {
                throw new Error('SMTP could not send the message.');
            }
        },
    };
}
