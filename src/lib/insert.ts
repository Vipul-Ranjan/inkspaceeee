import { useBoard } from '../store/board';
import type { CanvasElement } from '../types';
import { createAsset, normalizeImage, readImageSize } from './assets';
import { uid } from './geometry';
import { toast } from './toast';

export function viewportCenter() {
  const { camera } = useBoard.getState();
  const el = document.querySelector('[data-testid="canvas"]') as HTMLElement | null;
  const w = el?.clientWidth ?? innerWidth, h = el?.clientHeight ?? innerHeight;
  return { x: (w / 2 - camera.x) / camera.scale, y: (h / 2 - camera.y) / camera.scale };
}

export async function insertImageFiles(files: File[] | Blob[], at = viewportCenter()) {
  const st = useBoard.getState();
  if (!st.boardId || !files.length) return;
  const created: CanvasElement[] = [];
  let offset = 0;
  for (const f of files) {
    try {
      const blob = await normalizeImage(f);
      const { w, h } = await readImageSize(blob);
      const asset = await createAsset(blob, (f as File).name);
      const maxW = 640 / Math.max(0.5, st.camera.scale);
      const s = Math.min(1, maxW / w);
      created.push({
        id: uid(), boardId: st.boardId, type: 'image', assetId: asset.id,
        x: at.x - (w * s) / 2 + offset, y: at.y - (h * s) / 2 + offset, width: w * s, height: h * s,
        rotation: 0, scaleX: 1, scaleY: 1, z: st.nextZ() + created.length, updatedAt: 0,
      });
      offset += 24;
    } catch (e) {
      console.error(e);
      toast('Could not read that image', 'error');
    }
  }
  if (created.length) {
    st.commit(created);
    useBoard.setState({ tool: 'select', selected: created.map((c) => c.id) });
  }
}

export function pickFiles(accept: string, multiple = true): Promise<File[]> {
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = accept;
    i.multiple = multiple;
    i.onchange = () => res([...(i.files ?? [])]);
    i.click();
  });
}
