import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Folder,
  FolderOpen,
  FileCode,
  FileText,
  Image,
  Pin,
  ChevronRight,
  ChevronDown,
  Copy,
  Check,
  Save,
  X,
  RefreshCw,
  Maximize2,
  Minimize2,
  LoaderCircle,
  AlertCircle,
  ArrowLeft,
  Search,
  FolderGit2,
} from 'lucide-react';
import type { Workspace } from '../api';
import { ApiError, fileHash, getProjectFiles, getPinnedContent, togglePinnedFile, saveProjectFile } from '../api';
import { WorktreeModal } from './WorktreeModal';
import {
  type TreeNode,
  buildFileTree,
  filterTree,
  getFileCategory,
} from '../fileTree';
import '../file-explorer.css';
import { tr } from '../i18n';

export { type TreeNode, buildFileTree };

export interface FileExplorerPanelProps {
  workspace?: Workspace;
  workspaces?: Workspace[];
  /** The panel is on screen; the list is read again each time it comes back. */
  active?: boolean;
  onOpenFile?: (path: string) => void;
  onError?: (message: string) => void;
}

/** Hash of a file just saved: read back, because the server keeps the file's own line endings. */
async function savedHash(wsId: string, filePath: string, content: string): Promise<string> {
  const res = await fetch(`/api/workspaces/${encodeURIComponent(wsId)}/preview-file?path=${encodeURIComponent(filePath)}`, { cache: 'no-store' }).catch(() => null);
  const text = res?.ok ? await res.text() : content;
  // Someone wrote it again in between: keep the hash of what was saved, so the next save asks.
  return fileHash(text.replace(/\r\n/g, '\n') === content ? text : content);
}

export function getFileIcon(filename: string) {
  const category = getFileCategory(filename);
  if (category === 'image') return Image;
  if (category === 'code') return FileCode;
  return FileText;
}

export function FileExplorerPanel({ workspace, workspaces = [], active = true, onOpenFile, onError }: FileExplorerPanelProps) {
  const [fileList, setFileList] = useState<string[]>([]);
  const [pinnedPaths, setPinnedPaths] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [search, setSearch] = useState('');
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(new Set());
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [worktreeModalOpen, setWorktreeModalOpen] = useState(false);

  // Quick Editor states
  const [editingFile, setEditingFile] = useState<string | null>(null);
  /** The project the open file belongs to: it is saved there, whatever project is selected by then. */
  const [editingWs, setEditingWs] = useState('');
  const openedHash = useRef('');
  const openSeq = useRef(0);
  const [editorContent, setEditorContent] = useState<string>('');
  const [savedContent, setSavedContent] = useState<string>('');
  const [isLoadingContent, setIsLoadingContent] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [editorError, setEditorError] = useState<string>('');
  const [saveError, setSaveError] = useState<{ message: string; changed: boolean } | null>(null);
  const [isModal, setIsModal] = useState(false);
  const [mediaPreview, setMediaPreview] = useState<{ kind: 'image'; url: string } | null>(null);

  const gutterRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Load files and pinned files
  const loadFiles = useCallback(async () => {
    if (!workspace?.id) {
      setFileList([]);
      setPinnedPaths(new Set());
      return;
    }
    setLoading(true);
    try {
      const [filesRes, pinnedRes] = await Promise.all([
        getProjectFiles(workspace.id, '', true),
        getPinnedContent(workspace.id).catch(() => ({ files: [] })),
      ]);
      setFileList(filesRes.files || []);
      setTruncated(!!filesRes.truncated);
      const pinned = new Set<string>();
      if (Array.isArray(workspace.pinnedFiles)) {
        workspace.pinnedFiles.forEach(p => pinned.add(p));
      }
      if (Array.isArray(pinnedRes.files)) {
        pinnedRes.files.forEach(f => pinned.add(f.path));
      }
      setPinnedPaths(pinned);
    } catch (err) {
      onError?.((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [workspace?.id, workspace?.pinnedFiles, onError]);

  useEffect(() => {
    if (active) void loadFiles();
  }, [active, loadFiles]);

  // Build tree
  const fullTree = useMemo(() => {
    return buildFileTree(fileList, pinnedPaths);
  }, [fileList, pinnedPaths]);

  // Filter tree
  const { filtered: visibleTree, matchingDirs } = useMemo(() => {
    return filterTree(fullTree, search);
  }, [fullTree, search]);

  const toggleExpand = (dirPath: string) => {
    setExpandedPaths(prev => {
      const next = new Set(prev);
      if (next.has(dirPath)) {
        next.delete(dirPath);
      } else {
        next.add(dirPath);
      }
      return next;
    });
  };

  const handleCopyPath = (filePath: string, e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(filePath).then(() => {
      setCopiedPath(filePath);
      setTimeout(() => setCopiedPath(null), 1500);
    }).catch(() => {
      onError?.(tr("คัดลอกพาธไม่สำเร็จ"));
    });
  };

  const handleTogglePin = async (filePath: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!workspace?.id) return;
    try {
      const updated = await togglePinnedFile(workspace.id, filePath);
      const nextPinned = new Set(updated.pinnedFiles || []);
      setPinnedPaths(nextPinned);
    } catch (err) {
      onError?.((err as Error).message);
    }
  };

  // Open file in Quick Editor
  const handleOpenFile = async (filePath: string, wsId = workspace?.id, keepAsking = true) => {
    onOpenFile?.(filePath);
    if (!wsId) return;

    if (keepAsking && editingFile && editorContent !== savedContent) {
      const proceed = window.confirm(tr("คุณยังไม่ได้บันทึกไฟล์ปัจจุบัน ต้องการเปิดไฟล์ใหม่หรือไม่?"));
      if (!proceed) return;
    }

    const seq = ++openSeq.current;
    setEditingFile(filePath);
    setEditingWs(wsId);
    setIsLoadingContent(true);
    setEditorError('');
    setSaveError(null);
    setEditorContent('');
    setSavedContent('');
    setSaveStatus('idle');
    setMediaPreview(null);

    try {
      const url = `/api/workspaces/${encodeURIComponent(wsId)}/preview-file?path=${encodeURIComponent(filePath)}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (seq !== openSeq.current) return; // another file was opened meanwhile
      if (!res.ok) {
        const errorData = await res.json().catch(() => null);
        throw new Error(errorData?.error || tr`เปิดไฟล์ไม่สำเร็จ (${res.status})`);
      }

      const contentType = res.headers.get('content-type') || '';
      if (contentType.startsWith('image/')) {
        const blob = await res.blob();
        if (seq !== openSeq.current) return;
        const objectUrl = URL.createObjectURL(blob);
        setMediaPreview({ kind: 'image', url: objectUrl });
        setEditorContent('');
        setSavedContent('');
      } else {
        const text = await res.text(), hash = await fileHash(text);
        if (seq !== openSeq.current) return;
        openedHash.current = hash;
        // The text box only knows \n; the server puts the file's own line endings back.
        const shown = text.replace(/\r\n/g, '\n');
        setEditorContent(shown);
        setSavedContent(shown);
      }
    } catch (err) {
      if (seq === openSeq.current) setEditorError((err as Error).message);
    } finally {
      if (seq === openSeq.current) setIsLoadingContent(false);
    }
  };

  const handleCloseEditor = () => {
    if (editorContent !== savedContent) {
      const proceed = window.confirm(tr("คุณมีข้อมูลที่ยังไม่ได้บันทึก ต้องการปิดโปรแกรมแก้ไขหรือไม่?"));
      if (!proceed) return;
    }
    closeEditor();
  };

  const closeEditor = () => {
    openSeq.current++;
    setEditingFile(null);
    setEditorContent('');
    setSavedContent('');
    setEditorError('');
    setSaveError(null);
    setIsLoadingContent(false);
    setIsModal(false);
    if (mediaPreview?.url) {
      URL.revokeObjectURL(mediaPreview.url);
      setMediaPreview(null);
    }
  };

  // Another project was selected: a file with nothing unsaved closes, one with changes stays open.
  useEffect(() => {
    if (editingFile && workspace?.id && workspace.id !== editingWs && editorContent === savedContent) closeEditor();
  }, [workspace?.id]);

  const handleSaveFile = async (overwrite = false) => {
    if (!editingWs || !editingFile || isSaving || isLoadingContent || editorError || mediaPreview) return;
    setIsSaving(true);
    setSaveStatus('idle');
    setSaveError(null);

    try {
      const res = await saveProjectFile(editingWs, editingFile, editorContent, overwrite ? undefined : openedHash.current);
      if (res.success) {
        setSavedContent(editorContent);
        openedHash.current = await savedHash(editingWs, editingFile, editorContent);
        setSaveStatus('success');
        setTimeout(() => setSaveStatus('idle'), 2500);
      } else {
        throw new Error(tr("บันทึกไฟล์ไม่สำเร็จ"));
      }
    } catch (err) {
      // What was typed stays in the box; the reason is shown above it.
      setSaveStatus('error');
      setSaveError({ message: (err as Error).message, changed: err instanceof ApiError && err.status === 409 });
    } finally {
      setIsSaving(false);
    }
  };

  const handleTextareaScroll = (e: React.UIEvent<HTMLTextAreaElement>) => {
    if (gutterRef.current) {
      gutterRef.current.scrollTop = e.currentTarget.scrollTop;
    }
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault();
      void handleSaveFile();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const value = target.value;
      const updated = value.substring(0, start) + '  ' + value.substring(end);
      setEditorContent(updated);
      requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + 2;
      });
    }
  };

  const isDirty = editorContent !== savedContent;
  const lineCount = useMemo(() => {
    return editorContent ? editorContent.split('\n').length : 1;
  }, [editorContent]);

  // Tree node recursive renderer
  const renderTreeNode = (node: TreeNode, depth: number = 0) => {
    const isSearching = !!search.trim();
    const isExpanded = isSearching ? matchingDirs.has(node.path) : expandedPaths.has(node.path);
    const isSelected = editingFile === node.path;
    const isPinned = pinnedPaths.has(node.path);

    if (node.isDirectory) {
      const DirIcon = isExpanded ? FolderOpen : Folder;
      return (
        <div key={node.path} className="tree-node">
          <div className={`tree-node-item ${isSelected ? 'is-active' : ''}`}>
            <button type="button" className="tree-node-open" style={{ paddingLeft: `${depth * 14 + 6}px` }} aria-expanded={isExpanded} title={node.path} onClick={() => toggleExpand(node.path)}>
              <span className="node-toggle">
                {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </span>
              <span className="node-icon is-folder">
                <DirIcon size={15} />
              </span>
              <span className="node-name">{node.name}</span>
            </button>
            <div className="tree-node-actions">
              <button
                className="tree-action-btn"
                aria-label={tr("คัดลอกพาธโฟลเดอร์") + ` ${node.name}`}
                title={tr("คัดลอกพาธโฟลเดอร์")}
                onClick={e => handleCopyPath(node.path, e)}
              >
                {copiedPath === node.path ? <Check size={13} color="var(--green)" /> : <Copy size={13} />}
              </button>
            </div>
          </div>
          {isExpanded && node.children && node.children.length > 0 && (
            <div className="tree-children">
              {node.children.map(child => renderTreeNode(child, depth + 1))}
            </div>
          )}
        </div>
      );
    }

    const FileIcon = getFileIcon(node.name);
    const category = getFileCategory(node.name);

    return (
      <div key={node.path} className="tree-node">
        <div className={`tree-node-item ${isSelected ? 'is-active' : ''}`}>
          <button type="button" className="tree-node-open" style={{ paddingLeft: `${depth * 14 + 6}px` }} aria-current={isSelected || undefined} title={node.path} onClick={() => void handleOpenFile(node.path)}>
            <span className="node-toggle" />
            <span className={`node-icon ${category === 'code' ? 'is-code' : category === 'image' ? 'is-image' : ''}`}>
              <FileIcon size={14} />
            </span>
            <span className="node-name">{node.name}</span>
            {isPinned && (
              <span className="node-pin-badge" title={tr("ปักหมุดใน Context แล้ว")}>
                <Pin size={11} fill="currentColor" />
              </span>
            )}
          </button>
          <div className="tree-node-actions">
            <button
              className={`tree-action-btn ${isPinned ? 'is-pinned' : ''}`}
              aria-label={(isPinned ? tr("ยกเลิกการปักหมุด") : tr("ปักหมุดไฟล์เพื่อให้อยู่ใน Context")) + ` ${node.name}`}
              title={isPinned ? tr("ยกเลิกการปักหมุด") : tr("ปักหมุดไฟล์เพื่อให้อยู่ใน Context")}
              onClick={e => void handleTogglePin(node.path, e)}
            >
              <Pin size={13} fill={isPinned ? 'currentColor' : 'none'} />
            </button>
            <button
              className="tree-action-btn"
              aria-label={tr("คัดลอกพาธไฟล์") + ` ${node.name}`}
              title={tr("คัดลอกพาธไฟล์")}
              onClick={e => handleCopyPath(node.path, e)}
            >
              {copiedPath === node.path ? <Check size={13} color="var(--green)" /> : <Copy size={13} />}
            </button>
          </div>
        </div>
      </div>
    );
  };

  // Quick Editor Component
  const renderQuickEditor = () => {
    if (!editingFile) return null;
    const fileName = editingFile.split('/').pop() || editingFile;
    const isImg = mediaPreview !== null;

    return (
      <section className="quick-editor" aria-label={tr`โปรแกรมแก้ไขไฟล์ด่วน ${fileName}`}>
        <header className="quick-editor-header">
          <div className="quick-editor-info">
            <button
              className="tree-action-btn"
              title={tr("กลับไปที่รายการไฟล์")}
              onClick={handleCloseEditor}
            >
              <ArrowLeft size={15} />
            </button>
            <div className="quick-editor-path-wrapper">
              <span className="quick-editor-path" title={editingFile}>
                {fileName}
              </span>
              {editingWs !== workspace?.id && <small className="quick-editor-project">{workspaces.find(item => item.id === editingWs)?.name}</small>}
              {isDirty && !isImg && (
                <span className="quick-editor-dirty-indicator">
                  {tr("• ยังไม่บันทึก")}
                </span>
              )}
            </div>
          </div>
          <div className="quick-editor-controls">
            {!isImg && (
              <button
                className="quick-editor-save-btn"
                disabled={isSaving || !isDirty}
                onClick={() => void handleSaveFile()}
                title={tr("บันทึกไฟล์ (Ctrl+S)")}
              >
                {isSaving ? (
                  <LoaderCircle size={13} className="spin" />
                ) : (
                  <Save size={13} />
                )}
                <span>{tr("บันทึกไฟล์")}</span>
              </button>
            )}
            <button
              className="tree-action-btn"
              title={isModal ? tr("ย่อกลับเข้า Dock") : tr("ขยายเต็มหน้าจอ")}
              onClick={() => setIsModal(!isModal)}
            >
              {isModal ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
            <button
              className="tree-action-btn"
              title={tr("ปิดโปรแกรมแก้ไข")}
              onClick={handleCloseEditor}
            >
              <X size={14} />
            </button>
          </div>
        </header>

        {isLoadingContent ? (
          <div className="file-explorer-empty" role="status">
            <LoaderCircle size={22} className="spin" />
            <p>{tr("กำลังโหลดเนื้อหาไฟล์…")}</p>
          </div>
        ) : editorError ? (
          <div className="file-explorer-empty" role="alert">
            <AlertCircle size={24} color="#e06c75" />
            <p>{editorError}</p>
            <button className="secondary" onClick={() => void handleOpenFile(editingFile, editingWs)}>
              {tr("ลองใหม่")}
            </button>
          </div>
        ) : isImg ? (
          <div className="quick-editor-media">
            <img src={mediaPreview.url} alt={fileName} />
            <span style={{ fontSize: '11px', color: 'var(--dim)' }}>{editingFile}</span>
          </div>
        ) : (
          <>
            {saveError && (
              <div className="quick-editor-save-error" role="alert">
                <AlertCircle size={14} />
                <span>{saveError.message} {tr("ข้อความที่คุณแก้ยังอยู่ครบ")}</span>
                {saveError.changed && (
                  <div className="inline">
                    <button type="button" className="secondary" onClick={() => void handleOpenFile(editingFile, editingWs, false)}>{tr("ทิ้งที่แก้ แล้วโหลดไฟล์ล่าสุด")}</button>
                    <button type="button" className="secondary" onClick={() => void handleSaveFile(true)}>{tr("บันทึกทับด้วยของฉัน")}</button>
                  </div>
                )}
              </div>
            )}
            <div className="quick-editor-body">
              <div className="quick-editor-gutters" ref={gutterRef}>
                {Array.from({ length: lineCount }, (_, i) => (
                  <span key={i + 1} className="quick-editor-gutter-line">
                    {i + 1}
                  </span>
                ))}
              </div>
              <textarea
                ref={textareaRef}
                aria-label={tr`เนื้อหาไฟล์ ${fileName}`}
                className="quick-editor-textarea"
                value={editorContent}
                onChange={e => setEditorContent(e.target.value)}
                onScroll={handleTextareaScroll}
                onKeyDown={handleTextareaKeyDown}
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
              />
            </div>
            <footer className="quick-editor-footer">
              <div className="quick-editor-status">
                {saveStatus === 'success' && (
                  <span className="quick-editor-status is-success">
                    <Check size={12} /> {tr("บันทึกสำเร็จ")}
                  </span>
                )}
                {saveStatus === 'error' && (
                  <span className="quick-editor-status is-error">
                    <AlertCircle size={12} /> {tr("บันทึกผิดพลาด")}
                  </span>
                )}
                {saveStatus === 'idle' && (
                  <span>{isDirty ? tr("มีการเปลี่ยนแปลง") : tr("ไฟล์ไม่ถูกแก้ไข")}</span>
                )}
              </div>
              <div className="quick-editor-meta">
                <span>{lineCount} {tr("บรรทัด")}</span>
                <span>{editorContent.length} {tr("ตัวอักษร")}</span>
                <span>UTF-8</span>
              </div>
            </footer>
          </>
        )}
      </section>
    );
  };

  return (
    <div className="file-explorer-panel">
      {/* If Quick Editor is opened inside dock and not modal, show Quick Editor */}
      {editingFile && !isModal ? (
        renderQuickEditor()
      ) : (
        <>
          <div className="file-explorer-header">
            <div className="file-explorer-title">
              <Folder size={15} color="var(--accent)" />
              <h2>{tr("ไฟล์ในโปรเจกต์")}</h2>
              <span className="file-explorer-count">{fileList.length.toLocaleString()}{truncated ? '+' : ''} {tr("ไฟล์")}</span>
            </div>
            <div className="file-explorer-toolbar">
              <button
                type="button"
                className="btn-worktree-trigger"
                title={tr("จัดการ Git Worktrees (คู่ขนาน)")}
                onClick={() => setWorktreeModalOpen(true)}
              >
                <FolderGit2 size={12} />
                <span>Worktree</span>
              </button>
              <button
                className="tree-action-btn"
                title={tr("รีเฟรชรายการไฟล์")}
                disabled={loading}
                onClick={() => void loadFiles()}
              >
                <RefreshCw size={13} className={loading ? 'spin' : ''} />
              </button>
            </div>
          </div>

          <div className="file-explorer-search">
            <Search size={13} />
            <input
              type="text"
              placeholder={tr("ค้นหาไฟล์และโฟลเดอร์...")}
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
            {search && (
              <button
                className="file-explorer-search-clear"
                title={tr("ล้างคำค้นหา")}
                onClick={() => setSearch('')}
              >
                <X size={12} />
              </button>
            )}
          </div>

          <div className="file-explorer-content">
            {loading && fileList.length === 0 ? (
              <div className="file-explorer-empty">
                <LoaderCircle size={20} className="spin" />
                <p>{tr("กำลังค้นหาไฟล์ในโปรเจกต์…")}</p>
              </div>
            ) : !workspace?.id ? (
              <div className="file-explorer-empty">
                <p>{tr("กรุณาเลือกโปรเจกต์ก่อนดูไฟล์")}</p>
              </div>
            ) : visibleTree.length === 0 ? (
              <div className="file-explorer-empty">
                <p>
                  {search
                    ? tr`ไม่พบไฟล์ที่ตรงกับ "${search}"`
                    : tr("ไม่พบไฟล์ในโฟลเดอร์ของโปรเจกต์นี้")}
                </p>
              </div>
            ) : (
              visibleTree.map(node => renderTreeNode(node, 0))
            )}
          </div>
        </>
      )}

      {/* If Quick Editor is in modal mode, render in modal dialog backdrop */}
      {editingFile && isModal && (
        <div
          className="quick-editor-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={tr`แก้ไขไฟล์ ${editingFile}`}
          onKeyDown={e => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setIsModal(false);
            }
          }}
          onClick={e => {
            if (e.target === e.currentTarget) handleCloseEditor();
          }}
        >
          <div className="quick-editor-modal-content">
            {renderQuickEditor()}
          </div>
        </div>
      )}

      <WorktreeModal
        open={worktreeModalOpen}
        onClose={() => setWorktreeModalOpen(false)}
        wsId={workspace?.id || ''}
        onWorktreeCreated={() => void loadFiles()}
      />
    </div>
  );
}
