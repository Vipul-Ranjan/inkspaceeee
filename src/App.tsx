import { useEffect } from 'react';
import { LayoutGrid, Plus } from 'lucide-react';
import { useWorkspace } from './store/workspace';
import { useBoard } from './store/board';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { Toolbar } from './components/Toolbar';
import { SelectionBar } from './components/SelectionBar';
import { Toasts, UpdatePrompt, ZoomControls } from './components/Overlays';
import { PagesPane } from './components/PagesPane';
import { BoardCanvas } from './canvas/BoardCanvas';
import { useShortcuts } from './lib/shortcuts';
import { Button } from './components/ui';

export default function App() {
  const ready = useWorkspace((s) => s.ready);
  const sidebarOpen = useWorkspace((s) => s.sidebarOpen);
  const theme = useWorkspace((s) => s.theme);
  const current = useWorkspace((s) => s.currentBoardId);
  const loading = useBoard((s) => s.loading);
  const showPages = useBoard((s) => s.showPages);
  useShortcuts();

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#15171c' : '#4f46e5');
  }, [theme]);

  // Responsive: collapse sidebar on small screens
  useEffect(() => {
    if (innerWidth < 768) useWorkspace.getState().setSidebar(false);
  }, []);

  if (!ready) return <div className="flex h-full items-center justify-center text-slate-400">Opening your workspace…</div>;

  return (
    <div className="flex h-full w-full bg-slate-50 text-slate-800 dark:bg-[#0f1115] dark:text-slate-100">
      <div className={sidebarOpen ? 'block max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-40 max-md:shadow-float' : 'hidden'}>
        <Sidebar />
      </div>
      <main className="relative flex-1 overflow-hidden">
        {current ? (
          <div className="flex h-full">
            {showPages && <PagesPane />}
            <div className="relative h-full min-w-0 flex-1">
            <BoardCanvas />
            <TopBar />
            <div className="pointer-events-none absolute inset-x-0 top-16 z-20 flex flex-col items-center gap-2 px-2 max-lg:top-[68px]">
              <Toolbar />
              <SelectionBar />
            </div>
            <div className="pointer-events-none absolute bottom-3 right-3 z-20">
              <ZoomControls />
            </div>
            {loading && <div className="absolute inset-0 z-10 flex items-center justify-center text-slate-400">Loading board…</div>}
            </div>
          </div>
        ) : (
          <>
            <TopBar />
            <div className="flex h-full flex-col items-center justify-center gap-4 text-slate-500">
              <LayoutGrid size={40} className="text-slate-300" />
              <p>Pick a board from the sidebar, or start a new one.</p>
              <Button primary onClick={() => useWorkspace.getState().create('board', null)}>
                <Plus size={16} /> New board
              </Button>
            </div>
          </>
        )}
      </main>
      <Toasts />
      <UpdatePrompt />
    </div>
  );
}
