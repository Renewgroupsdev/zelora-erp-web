import { MailMessage, mailError } from './mail.service';
import { draftFrom, mailDocument, splitAddresses } from './mail.util';

const mail: MailMessage = {
  uid: 1, subject: 'Quote', date: null, seen: true, html: '', text: 'Hello', attachments: [], reply_to: [],
  from: [{ name: 'Asha', email: 'asha@x.com' }], to: [{ name: '', email: 'me@r.com' }, { name: '', email: 'bo@x.com' }], cc: [],
};

describe('mail helpers', () => {
  it('shows the whole message, not the first letter of a debug string', () => {
    expect(mailError({ error: { message: 'Could not save.', errors: { exception: 'SQLSTATE...' } } })).toBe('Could not save.');
    expect(mailError({ error: { message: 'Validation failed.', errors: { email: ['Bad email.'] } } })).toBe('Bad email.');
  });

  it('reads typed addresses', () => {
    expect(splitAddresses('a@x.com, B <b@y.com>; ')).toEqual(['a@x.com', 'b@y.com']);
  });

  it('replies to the sender and leaves me out of reply all', () => {
    const d = draftFrom(mail, 'replyAll', 'me@r.com');
    expect(d.to).toBe('asha@x.com');
    expect(d.cc).toBe('bo@x.com');
    expect(d.subject).toBe('Re: Quote');
    expect(d.body).toContain('> Hello');
  });

  it('blocks remote images until asked and escapes plain text', () => {
    expect(mailDocument({ html: '', text: '<b>' }, false)).toContain('&lt;b&gt;');
    expect(mailDocument(mail, false)).not.toContain('https:');
    expect(mailDocument(mail, true)).toContain('img-src data: https:');
  });
});
