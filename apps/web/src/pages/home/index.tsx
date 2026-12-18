import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { observer, useService } from '@rabjs/react';
import { Upload } from 'lucide-react';
import { HomeService } from './home.service';
import { TextInputBar } from '../../components/text-input-bar';
import FilterTabs from '../../components/filter-tabs';
import TransferList from '../../components/transfer-list';
import { ToastService } from '../../components/toast/toast.service';
import { getMimeTypeFromExtension, getZenBridge } from '../../lib/zen-bridge';
import { hasDraggedFiles, readDroppedFiles, snapshotDroppedSources } from './drop-files';

const HomeContent = observer(() => {
  const homeService = useService(HomeService);
  const toastService = useService(ToastService);
  const location = useLocation();
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (homeService.transfers.length === 0) {
      void homeService.loadTransfers();
    } else {
      void homeService.refreshTransfers();
    }
  }, [homeService, location.key]);

  // Listen to native desktop (Tauri) file drop events when running inside the desktop shell.
  useEffect(() => {
    const bridge = getZenBridge();
    if (!bridge.onFileDrop || !bridge.readFile) return;

    const handleNativeFileDrop = async (paths: string[]) => {
      setIsDragging(false);
      if (!Array.isArray(paths) || paths.length === 0) return;

      const files: { name: string; size: number; type?: string; data?: ArrayBuffer }[] = [];
      let failedCount = 0;

      for (const filePath of paths) {
        const name = filePath.split(/[/\\]/).pop() || '';
        if (!name || name.startsWith('.')) continue;

        try {
          const data = await bridge.readFile!(filePath);
          files.push({
            name,
            size: data.byteLength,
            type: getMimeTypeFromExtension(name),
            data,
          });
        } catch (error) {
          failedCount += 1;
          console.error('Failed to read dropped file:', filePath, error);
        }
      }

      if (files.length > 0) {
        homeService.sendFiles(files);
      } else if (failedCount > 0) {
        toastService.show('读取拖入的文件失败，请重试', 'error');
      }
    };

    const handleNativeDragState = (dragging: boolean) => {
      setIsDragging(dragging);
    };

    bridge.onFileDrop(handleNativeFileDrop);
    bridge.onFileDragState?.(handleNativeDragState);
    return () => {
      bridge.removeFileDropListener?.(handleNativeFileDrop);
      bridge.removeFileDragStateListener?.(handleNativeDragState);
    };
  }, [homeService, toastService]);

  // Handle HTML5 drag-and-drop at the window level while on the transfer page so
  // virtualized list rows, images, buttons, text inputs, and headers never swallow drops.
  useEffect(() => {
    const handleWindowDragEnter = (event: DragEvent) => {
      if (!hasDraggedFiles(event.dataTransfer)) return;
      event.preventDefault();
      setIsDragging(true);
    };

    const handleWindowDragOver = (event: DragEvent) => {
      if (!hasDraggedFiles(event.dataTransfer)) return;
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'copy';
      }
      setIsDragging(true);
    };

    const handleWindowDragLeave = (event: DragEvent) => {
      if (event.relatedTarget === null) {
        setIsDragging(false);
      }
    };

    const handleWindowDrop = async (event: DragEvent) => {
      if (!hasDraggedFiles(event.dataTransfer)) {
        setIsDragging(false);
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      setIsDragging(false);

      const snapshot = snapshotDroppedSources(event.dataTransfer);
      try {
        const files = await readDroppedFiles(snapshot, getMimeTypeFromExtension);
        if (files.length > 0) {
          homeService.sendFiles(files);
        }
      } catch (error) {
        console.error('Failed to process dropped files:', error);
        toastService.show('读取拖入的文件失败，请重试', 'error');
      }
    };

    const resetDragging = () => setIsDragging(false);

    window.addEventListener('dragenter', handleWindowDragEnter, true);
    window.addEventListener('dragover', handleWindowDragOver, true);
    window.addEventListener('dragleave', handleWindowDragLeave, true);
    window.addEventListener('drop', handleWindowDrop, true);
    window.addEventListener('dragend', resetDragging, true);
    window.addEventListener('blur', resetDragging);

    return () => {
      window.removeEventListener('dragenter', handleWindowDragEnter, true);
      window.removeEventListener('dragover', handleWindowDragOver, true);
      window.removeEventListener('dragleave', handleWindowDragLeave, true);
      window.removeEventListener('drop', handleWindowDrop, true);
      window.removeEventListener('dragend', resetDragging, true);
      window.removeEventListener('blur', resetDragging);
    };
  }, [homeService, toastService]);

  const openFilePicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFileSelect = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const selectedFiles = Array.from(event.target.files || []);
      if (selectedFiles.length === 0) return;

      try {
        const buffers = await Promise.all(selectedFiles.map((file) => file.arrayBuffer()));
        homeService.sendFiles(
          selectedFiles.map((file, index) => ({
            name: file.name,
            size: file.size,
            type: file.type || getMimeTypeFromExtension(file.name),
            data: buffers[index],
          }))
        );
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    },
    [homeService]
  );

  return (
    <main className="relative flex min-h-0 flex-1 flex-col">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleFileSelect}
        aria-label="选择要发送的文件"
      />

      <div className="mx-auto flex h-full w-full max-w-[860px] min-h-0 flex-col">
        <section className="shrink-0 px-5 pt-5 md:px-6 md:pt-6">
          <TextInputBar onPickFiles={openFilePicker} />
        </section>

        <section className="mt-6 flex min-h-0 flex-1 flex-col" aria-label="传输记录">
          <FilterTabs />
          <TransferList onPickFiles={openFilePicker} />
        </section>
      </div>

      {isDragging && (
        <div className="pointer-events-none fixed inset-3 z-50 flex items-center justify-center rounded-[24px] border-2 border-dashed border-[var(--accent)] bg-[color-mix(in_srgb,var(--bg-primary)_88%,transparent)] backdrop-blur-sm">
          <div className="text-center">
            <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-[20px] bg-[var(--accent-soft)] text-[var(--accent)]">
              <Upload size={28} strokeWidth={1.8} />
            </div>
            <p className="text-xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              松开即可上传
            </p>
            <p className="mt-2 text-[13px] text-[var(--text-secondary)]">支持多文件和文件夹</p>
          </div>
        </div>
      )}
    </main>
  );
});

export default HomeContent;
