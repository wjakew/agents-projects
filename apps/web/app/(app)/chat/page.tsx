import { CHAT_DEFAULT_CHANNEL } from '@ap/shared';
import { redirect } from 'next/navigation';

export default function Page() {
  redirect(`/chat/${CHAT_DEFAULT_CHANNEL}`);
}
