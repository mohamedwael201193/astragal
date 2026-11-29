import { MotionConfig } from 'framer-motion';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './fonts.css';
import './index.css';

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1, staleTime: 15_000 } },
});

/* No Lenis, no cursor follower, no magnetic pull (identity audit,
 * 2026-11-29): the smooth-scroll + mouse-follow stack was Pocket Drop's
 * signature feel — the same ease the user caught on Coldread. Astragal
 * scrolls natively; its motion explains the mechanism (pinned story,
 * shatter, scroll-scatter), never the pointer. The `?nolenis` query param
 * the capture scripts pass is now a harmless no-op. The `lenis` package
 * stays listed in package.json (unused) until the lockfile is regenerated;
 * it is not imported anywhere. */
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </QueryClientProvider>
    </MotionConfig>
  </StrictMode>,
);
