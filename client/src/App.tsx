import { lazy, Suspense, useState } from 'react';
import { Banner, Toast } from './components';
import { LoadingGate } from './Loading';
import { HowToPlayPage } from './HowToPlay';
import { Lobby } from './Lobby';
import { useRoute, navigate } from './router';
import { GuestEntry, JoinFlow, Landing, PlayAI, PlayFriends, UpdateScreen } from './Screens';
import { useApp } from './store';
import { Table } from './Table';
import { Play21Page } from './Table21';
import { CareerPage } from './Career';
import { HandsPage, ProgressPage } from './Progress';
import { AdminPage } from './Admin';
import { Intro, introWanted } from './intro/Intro';

// Dev-only preview route (tree-shaken from production builds).
const LoadingPreview = import.meta.env.DEV ? lazy(() => import('./LoadingPreview')) : null;

function Routed() {
  const route = useRoute();
  const { identity } = useApp();
  switch (route.name) {
    case 'loading':
      return LoadingPreview ? (
        <Suspense fallback={null}>
          <LoadingPreview />
        </Suspense>
      ) : (
        <Landing />
      );
    case 'bj21':
      return <Play21Page />;
    case 'career':
      return <CareerPage game={route.game} />;
    case 'progress':
      return <ProgressPage />;
    case 'hands':
      return <HandsPage />;
    case 'how':
      return <HowToPlayPage />;
    case 'profile':
      return <GuestEntry mode="edit" onDone={() => navigate('/')} />;
    case 'admin':
      return <AdminPage />;
    case 'friends':
      return identity ? <PlayFriends /> : <GuestEntry mode="new" />;
    case 'ai':
      return <PlayAI />;
    case 'join':
      return identity ? <JoinFlow code={route.code} /> : <GuestEntry mode="new" invite={route.code.toUpperCase().slice(0, 5)} />;
    default:
      return <Landing />;
  }
}

export function App() {
  const { room, unsupported } = useApp();
  const [intro, setIntro] = useState(introWanted);
  let screen;
  if (unsupported) screen = <UpdateScreen />;
  else if (room) screen = room.phase === 'lobby' || room.phase === 'rematch' ? <Lobby /> : <Table />;
  else screen = <Routed />;
  return (
    <div className="app">
      <Banner />
      {screen}
      <Toast />
      {!intro && <LoadingGate />}
      {intro && <Intro onDone={() => setIntro(false)} />}
    </div>
  );
}
