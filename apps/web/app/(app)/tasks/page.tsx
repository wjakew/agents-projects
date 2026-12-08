import type { Metadata } from 'next';
import { TasksList } from './tasks-list';

export const metadata: Metadata = { title: 'Zadania' };

export default function Page() {
  return <TasksList />;
}
