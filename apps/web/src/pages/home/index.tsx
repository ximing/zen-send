import React, { useCallback, useEffect, useRef, useState } from 'react';
import { observer, useService } from '@rabjs/react';
import { Upload } from 'lucide-react';
import { HomeService } from './home.service';
import { TextInputBar } from '../../components/text-input-bar';
import FilterTabs from '../../components/filter-tabs';
import TransferList from '../../components/transfer-list';
import { getMimeTypeFromExtension } from '../../lib/zen-bridge';

const HomeContent = observer(() => {
  const homeService = useService(HomeService);
  const [isDragging, setIsDragging] = useState(false);
  const dragDepthRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    homeService.loadTransfers();
  }, [homeService]);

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

  const handleDragEnter = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragging(true);
  }, []);

  const handleDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
  }, []);

  const handleDragLeave = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDragging(false);
  }, []);

  const handleDrop = useCallback(
    async (event: React.DragEvent) => {
      event.preventDefault();
      event.stopPropagation();
      dragDepthRef.current = 0;
      setIsDragging(false);

      const files: { name: string; size: number; type?: string; data?: ArrayBuffer }[] = [];
      const items = event.dataTransfer.items;
      const MAX_DEPTH = 10;

      const processEntry = async (entry: FileSystemEntry, depth: number): Promise<void> => {
        if (depth > MAX_DEPTH) return;

        if (entry.isFile) {
          const fileEntry = entry as FileSystemFileEntry;
          const file = await new Promise<File>((resolve, reject) => {
            fileEntry.file(resolve, reject);
          });

          if (file.name.startsWith('.')) return;

          const buffer = await file.arrayBuffer();
          const type = file.type || getMimeTypeFromExtension(file.name);
          files.push({ name: file.name, size: file.size, type, data: buffer });
        } else if (entry.isDirectory) {
          const dirEntry = entry as FileSystemDirectoryEntry;
          const reader = dirEntry.createReader();
          const entries = await new Promise<FileSystemEntry[]>((resolve, reject) => {
            reader.readEntries(resolve, reject);
          });
          for (const childEntry of entries) {
            await processEntry(childEntry, depth + 1);
          }
        }
      };

      for (const item of Array.from(items)) {
        const entry = item.webkitGetAsEntry?.();
        if (entry) {
          await processEntry(entry, 0);
        } else {
          const file = item.getAsFile();
          if (file && !file.name.startsWith('.')) {
            const buffer = await file.arrayBuffer();
            const type = file.type || getMimeTypeFromExtension(file.name);
            files.push({ name: file.name, size: file.size, type, data: buffer });
          }
        }
      }

      if (files.length > 0) homeService.sendFiles(files);
    },
    [homeService]
  );

  return (
    <main
      className="relative flex min-h-0 flex-1 flex-col"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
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

        <section className="mt-7 flex min-h-0 flex-1 flex-col" aria-label="传输记录">
          <FilterTabs />
          <TransferList onPickFiles={openFilePicker} />
        </section>
      </div>

      {isDragging && (
        <div className="pointer-events-none absolute inset-3 z-50 flex items-center justify-center rounded-[24px] border-2 border-dashed border-[var(--accent)] bg-[color-mix(in_srgb,var(--bg-primary)_88%,transparent)] backdrop-blur-sm">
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
