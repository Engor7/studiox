// File System Access: то, чего ещё нет в стандартных типах TypeScript.
interface FsaPermission {
  mode?: 'read' | 'readwrite'
}

interface FileSystemHandle {
  queryPermission(d?: FsaPermission): Promise<PermissionState>
  requestPermission(d?: FsaPermission): Promise<PermissionState>
}

interface Window {
  showDirectoryPicker?: (o?: { id?: string; mode?: 'read' | 'readwrite'; startIn?: 'documents' | 'desktop' | 'downloads' | 'videos' }) => Promise<FileSystemDirectoryHandle>
}
