const smsSettings = ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_MESSAGING_SERVICE_SID', 'TWILIO_FROM'];
const internationalPhone = /^\+[1-9]\d{1,14}$/;
const shortCode = /^\d{5,6}$/;
const senderId = /^(?=[A-Za-z0-9 ]*[A-Za-z])[A-Za-z0-9 ]{1,11}$/;
export function createSmsSender(env = process.env) {
    if (!smsSettings.some(key => env[key]?.trim()))
        return undefined;
    const accountSid = env.TWILIO_ACCOUNT_SID?.trim() ?? '';
    const authToken = env.TWILIO_AUTH_TOKEN?.trim() ?? '';
    const serviceSid = env.TWILIO_MESSAGING_SERVICE_SID?.trim() ?? '';
    const from = env.TWILIO_FROM?.trim() ?? '';
    if (!/^AC[0-9a-fA-F]{32}$/.test(accountSid) || !/^[!-~]+$/.test(authToken)) {
        throw new Error('Configure a valid TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN to send SMS.');
    }
    if (serviceSid) {
        if (!/^MG[0-9a-fA-F]{32}$/.test(serviceSid)) {
            throw new Error('TWILIO_MESSAGING_SERVICE_SID must be a valid Twilio Messaging Service SID.');
        }
    }
    else if (!internationalPhone.test(from) && !shortCode.test(from) && !senderId.test(from)) {
        throw new Error('Configure TWILIO_MESSAGING_SERVICE_SID or a valid TWILIO_FROM sender.');
    }
    const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;
    const authorization = `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`;
    return {
        async send({ to, text }) {
            if (!internationalPhone.test(to))
                throw new Error('A valid international recipient phone number is required.');
            if (!text.trim() || text.length > 1600)
                throw new Error('SMS text must contain 1 to 1600 characters.');
            const body = new URLSearchParams({ To: to, Body: text });
            if (serviceSid)
                body.set('MessagingServiceSid', serviceSid);
            else
                body.set('From', from);
            try {
                const response = await fetch(endpoint, {
                    method: 'POST',
                    headers: {
                        Authorization: authorization,
                        'Content-Type': 'application/x-www-form-urlencoded',
                    },
                    body,
                    redirect: 'error',
                    signal: AbortSignal.timeout(10_000),
                });
                await response.body?.cancel();
                if (!response.ok)
                    throw new Error('SMS request rejected.');
            }
            catch {
                throw new Error('Twilio could not send the SMS.');
            }
        },
    };
}
