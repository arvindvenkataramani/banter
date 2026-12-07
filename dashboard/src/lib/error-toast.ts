import { toast } from 'sonner'

// Errors stay until dismissed and carry a Copy action, since a toast is hard
// to select by dragging.
export function errorToast(message: string): void {
  toast.error(message, {
    duration: Infinity,
    action: {
      label: 'Copy',
      onClick: (event) => {
        event.preventDefault()
        navigator.clipboard.writeText(message).then(
          () => toast.success('Copied'),
          () => toast.error('Copy failed', { duration: Infinity }),
        )
      },
    },
  })
}
