import React, { useEffect, useState } from 'react';
import { CreateEventPage } from './pages/CreateEventPage.tsx';
import { EventRoomPage } from './pages/EventRoomPage.tsx';

function getEventIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/e\/([A-Za-z0-9_-]+)/);
  return match ? match[1] : null;
}

export const App: React.FC = () => {
  const [pathname, setPathname] = useState<string>(() => window.location.pathname);

  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = (to: string) => {
    window.history.pushState({}, '', to);
    setPathname(new URL(to, window.location.origin).pathname);
    window.scrollTo({ top: 0 });
  };

  const eventId = getEventIdFromPath(pathname);
  if (eventId) {
    return <EventRoomPage eventId={eventId} onNavigateHome={() => navigate('/')} />;
  }
  return (
    <CreateEventPage
      onCreated={(id, justCreated) => navigate(justCreated ? `/e/${id}?share=1` : `/e/${id}`)}
    />
  );
};
