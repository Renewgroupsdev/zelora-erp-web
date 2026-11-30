import Swal from 'sweetalert2';

/** `whatsapp_link` of a booking response (APPOINTMENT_WHATSAPP_VIA=link on the server). */
export interface WhatsAppLink { url: string; phone: string; text: string; }

/**
 * Link mode: the clinic's number stays on the WhatsApp / WhatsApp Business app, so the confirmation is not sent by the
 * server. After a booking this asks to open WhatsApp (web / desktop, signed in with the clinic's number) with the message
 * ready; the staff member only presses Send. A click opens the window, so the browser does not block it as a pop-up.
 */
export function offerWhatsAppLink(link: WhatsAppLink | null | undefined): void {
  if (!link?.url) return;
  void Swal.fire({
    icon: 'success',
    title: 'Send the WhatsApp confirmation',
    html: `Opens WhatsApp with the confirmation for <b>+${link.phone}</b> ready to send. Press <b>Send</b> in WhatsApp.`,
    showCancelButton: true,
    confirmButtonText: 'Open WhatsApp',
    cancelButtonText: 'Not now',
    confirmButtonColor: '#25d366',
  }).then(r => { if (r.isConfirmed) window.open(link.url, '_blank', 'noopener'); });
}
