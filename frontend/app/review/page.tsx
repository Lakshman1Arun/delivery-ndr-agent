import { redirect } from 'next/navigation';

// Keep previously submitted reviewer links working.
export default function ReviewRedirect() {
  redirect('/ops');
}
