import Swal from 'sweetalert2';

/** The success message every HR save / submit / decision shows: a centered alert that stays until the user clicks OK. */
export function hrSuccess(title: string, text?: string): Promise<unknown> {
  return Swal.fire({ icon: 'success', title, text, confirmButtonText: 'OK', confirmButtonColor: '#6C63FF' });
}
