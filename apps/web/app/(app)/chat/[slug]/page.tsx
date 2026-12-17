import { CHAT_WALL_SLUG } from '@ap/shared';
import type { Metadata } from 'next';
import { ChatView } from '@/components/chat/chat-view';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return { title: slug === CHAT_WALL_SLUG ? 'Tablica' : `#${decodeURIComponent(slug)} · Czat` };
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <ChatView slug={decodeURIComponent(slug).toLowerCase()} />;
}
