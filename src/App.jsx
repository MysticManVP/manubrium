import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { getAuth, onAuthChange, getViews, request, updateActive } from './api/client.js';
import { useRoute, navigate } from './lib/router.js';
import { TopBar } from './components/TopBar.jsx';
import { Auth } from './screens/Auth.jsx';
import { Home } from './screens/Home.jsx';
import { Library } from './screens/Library.jsx';
import { Details } from './screens/Details.jsx';
import { Person } from './screens/Person.jsx';
import { loadWatchlist } from './lib/watchlist.js';
import { Downloads } from './screens/Downloads.jsx';
import { startDownloads } from './lib/downloads.js';
import { Search } from './screens/Search.jsx';
import { Requests } from './screens/Requests.jsx';
import { startRequests } from './lib/requests.js';
import { Settings } from './screens/Settings.jsx';
import { Page } from './components/Page.jsx';
import { useNotice } from './lib/notice.js';
import { startSocket } from './lib/socket.js';
import { startRemote } from './lib/remote.js';
import { startTogether } from './lib/together.js';
import { ErrorBoundary } from './components/Problem.jsx';

// The player (with its streaming library) is most of the code, so it loads after the first screen.
const loadPlayer = () => import('./screens/Player.jsx');
const Player = lazy(() => loadPlayer().then((m) => ({ default: m.Player })));
if (typeof requestIdleCallback === 'function') setTimeout(() => requestIdleCallback(loadPlayer), 1500);

startTogether();
startRemote();
startDownloads();
startSocket();
startRequests();

export default function App() {
  return (
    <>
      <Screens />
      <Notice />
    </>
  );
}

function Notice() {
  const text = useNotice();
  return text && <div className="snack glass" style={{ zIndex: 300 }} role="status">{text}</div>;
}

function Screens() {
  const [auth, setAuthState] = useState(getAuth());
  const [views, setViews] = useState([]);
  const [offline, setOffline] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const route = useRoute();

  const [adding, setAdding] = useState(false);
  const activeKey = useRef(auth?.key);

  useEffect(
    () =>
      onAuthChange((a) => {
        setAdding(false);
        // switching to a different account starts fresh on Home
        if (activeKey.current !== a?.key) {
          activeKey.current = a?.key;
          setViews([]);
          if (a) navigate('/', { replace: true });
        }
        setAuthState(a);
      }),
    [],
  );
  useEffect(() => {
    const open = () => setAdding(true);
    window.addEventListener('manubrium:add-account', open);
    return () => window.removeEventListener('manubrium:add-account', open);
  }, []);
  useEffect(() => {
    if (!auth) return;
    let alive = true;
    setOffline(false);
    getViews()
      .then((r) => alive && setViews(r.Items || []))
      .catch(() => alive && setOffline(true));
    loadWatchlist().catch(() => {});
    // keep the avatar in sync with the server profile picture
    request('/Users/Me')
      .then((u) => alive && u && (u.PrimaryImageTag || null) !== (auth.userImageTag || null) && updateActive({ userImageTag: u.PrimaryImageTag || null }))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [auth?.key, attempt]);

  if (!auth) return <Auth />;
  if (adding) return <Auth onCancel={() => setAdding(false)} />;
  if (route.name === 'play') return (
      <ErrorBoundary key={route.id}>
        <Suspense fallback={<div className="player" />}>
          <Player id={route.id} query={route.query} />
        </Suspense>
      </ErrorBoundary>
    );

  let page;
  switch (route.name) {
    case 'library':
      page = <Library key={route.id} id={route.id} />;
      break;
    case 'item':
      page = <Details key={route.id} id={route.id} query={route.query} />;
      break;
    case 'downloads':
      page = <Downloads />;
      break;
    case 'person':
      page = <Person key={route.id} id={route.id} />;
      break;
    case 'search':
      page = <Search />;
      break;
    case 'request':
      page = <Requests />;
      break;
    case 'settings':
      page = <Settings />;
      break;
    default:
      page = <Home key={attempt} views={views} offline={offline} onRetry={() => setAttempt((n) => n + 1)} />;
  }

  return (
    <div className="shell" key={auth.key}>
      <TopBar route={route} views={views} />
      <Page key={route.entry}>
        <ErrorBoundary>{page}</ErrorBoundary>
      </Page>
    </div>
  );
}
