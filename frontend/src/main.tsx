import { MotionConfig } from 'framer-motion';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Lenis from 'lenis';
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { Cursor } from './components/bits';
import './fonts.css';
import './index.css';

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1, staleTime: 15_000 } },
});

function SmoothScroll() {
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (new URLSearchParams(location.search).has('nolenis')) return;
    const lenis = new Lenis({ lerp: 0.1, anchors: { offset: -80 } });
    let r = 0;
    const raf = (t: number) => {
      lenis.raf(t);
      r = requestAnimationFrame(raf);
    };
    r = requestAnimationFrame(raf);
    return () => {
      cancelAnimationFrame(r);
      lenis.destroy();
    };
  }, []);
  return null;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <SmoothScroll />
          <Cursor />
          <App />
        </BrowserRouter>
      </QueryClientProvider>
    </MotionConfig>
  </StrictMode>,
);
