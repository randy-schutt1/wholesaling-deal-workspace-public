// Property photos: a thumbnail grid plus a full-screen slideshow, so the operator can
// recognise which house a record refers to. Images are stored locally as Blobs and never
// uploaded anywhere (see src/services/photoService.ts).

import { useEffect, useRef, useState } from 'react';
import type { Property, PropertyPhoto } from '../../../domain/types';
import { useBlobUrls, useQuery } from '../../../app/hooks';
import { repos } from '../../../storage/repositories/repos';
import { ConfirmDialog, EvidenceBadge, Field, Modal, ProvenanceEditor } from '../../../components/ui';
import { formatDateTime } from '../../../utils/util';
import {
  ACCEPT_ATTRIBUTE, MAX_PHOTOS_PER_PROPERTY, addPhotos, deletePhoto, formatBytes,
  movePhoto, photosForProperty, setCoverPhoto,
} from '../../../services/photoService';

export default function PhotosTab({ property, operatorId }: { property: Property; operatorId: string }) {
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [slideshowAt, setSlideshowAt] = useState<number | null>(null);
  const [editing, setEditing] = useState<PropertyPhoto | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<PropertyPhoto | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const { data: photos } = useQuery(() => photosForProperty(property.id), [property.id], ['propertyPhotos']);
  const list = photos ?? [];
  const thumbUrls = useBlobUrls(list.map((p) => p.thumbnail));
  const totalBytes = list.reduce((sum, p) => sum + (p.byteSize || 0), 0);

  const ingest = async (files: File[]) => {
    if (files.length === 0) return;
    setBusy(true);
    setErrors([]);
    try {
      const result = await addPhotos(property.id, files, operatorId);
      setErrors(result.errors);
    } catch (error) {
      setErrors([error instanceof Error ? error.message : String(error)]);
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  return (
    <div>
      <div className="card">
        <div className="row between">
          <h2>Photos</h2>
          <div className="row">
            {list.length > 0 && (
              <button className="btn small" onClick={() => setSlideshowAt(0)}>▶ Start slideshow</button>
            )}
            <button className="btn small primary" disabled={busy} onClick={() => fileInput.current?.click()}>
              {busy ? 'Adding…' : '+ Add photos'}
            </button>
          </div>
        </div>
        <input ref={fileInput} type="file" accept={ACCEPT_ATTRIBUTE} multiple hidden
          aria-label="Add photos"
          onChange={(e) => ingest(Array.from(e.target.files ?? []))} />

        <div
          className={`photo-dropzone${dragOver ? ' over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            ingest(Array.from(e.dataTransfer.files ?? []));
          }}
        >
          Drag photos here, or use <strong>+ Add photos</strong>. JPEG, PNG, WebP, GIF, AVIF, or BMP —
          up to {MAX_PHOTOS_PER_PROPERTY} per property.
        </div>

        <p className="small muted">
          Photos are stored in this browser profile on this device and are never uploaded. They are
          resized for storage, so they are a visual reference — not an inspection, appraisal, or
          condition record. {list.length > 0 && <>Currently {list.length} photo{list.length === 1 ? '' : 's'}, {formatBytes(totalBytes)} — included in JSON backups, which grow accordingly.</>}
        </p>

        {errors.length > 0 && (
          <div className="notice error small">
            {errors.map((e, i) => <div key={i}>{e}</div>)}
          </div>
        )}

        {list.length === 0 ? (
          <p className="muted">No photos yet. Add exterior shots, street view, or listing screenshots to recognise this house at a glance.</p>
        ) : (
          <div className="photo-grid">
            {list.map((photo, index) => (
              <figure key={photo.id} className="photo-card">
                <button type="button" className="photo-thumb" onClick={() => setSlideshowAt(index)}
                  aria-label={`Open photo ${index + 1} of ${list.length}${photo.caption ? `: ${photo.caption}` : ''}`}>
                  {thumbUrls[index] && (
                    <img src={thumbUrls[index]} alt={photo.caption || `Photo ${index + 1} of ${property.address1}`} loading="lazy" />
                  )}
                  {photo.isCover && <span className="photo-cover-flag">Cover</span>}
                </button>
                <figcaption>
                  <div className="small photo-caption">{photo.caption || <span className="muted">No caption</span>}</div>
                  <div className="row small photo-actions">
                    <button className="btn small" disabled={index === 0} title="Move earlier"
                      aria-label={`Move photo ${index + 1} earlier`}
                      onClick={() => movePhoto(property.id, photo.id, -1)}>←</button>
                    <button className="btn small" disabled={index === list.length - 1} title="Move later"
                      aria-label={`Move photo ${index + 1} later`}
                      onClick={() => movePhoto(property.id, photo.id, 1)}>→</button>
                    <button className="btn small" disabled={photo.isCover}
                      onClick={() => setCoverPhoto(property.id, photo.id)}>Cover</button>
                    <button className="btn small" onClick={() => setEditing(photo)}>Edit</button>
                    <button className="btn small danger" onClick={() => setConfirmDelete(photo)}>Remove</button>
                  </div>
                </figcaption>
              </figure>
            ))}
          </div>
        )}
      </div>

      {slideshowAt !== null && list.length > 0 && (
        <Slideshow photos={list} startAt={Math.min(slideshowAt, list.length - 1)}
          property={property} onClose={() => setSlideshowAt(null)} />
      )}
      {editing && <PhotoDetailsModal photo={editing} operatorId={operatorId} onClose={() => setEditing(null)} />}
      {confirmDelete && (
        <ConfirmDialog
          title="Remove photo"
          scope={`This permanently removes "${confirmDelete.originalFileName || 'this photo'}" from this device. It is not recoverable except from a backup taken before now.`}
          onClose={() => setConfirmDelete(null)}
          onConfirm={async () => {
            await deletePhoto(confirmDelete, operatorId);
            setConfirmDelete(null);
          }} />
      )}
    </div>
  );
}

/** Full-screen viewer: arrow keys and on-screen controls, Escape to close. */
function Slideshow({ photos, startAt, property, onClose }: {
  photos: PropertyPhoto[]; startAt: number; property: Property; onClose: () => void;
}) {
  const [index, setIndex] = useState(startAt);
  const [playing, setPlaying] = useState(false);
  const safeIndex = Math.min(index, photos.length - 1);
  const current = photos[safeIndex];
  // A URL is held for every photo, not just the visible one: revoking on each step would
  // race a fast arrow-key sweep and blank an image mid-load. The browser still decodes
  // only what it paints, and the Blobs are already in memory.
  const urls = useBlobUrls(photos.map((p) => p.image));
  const url = urls[safeIndex];

  const go = (delta: number) => setIndex((i) => (i + delta + photos.length) % photos.length);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
      if (e.key === ' ') { e.preventDefault(); setPlaying((p) => !p); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photos.length]);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => go(1), 3500);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, photos.length]);

  if (!current) return null;
  return (
    <div className="slideshow" role="dialog" aria-modal="true"
      aria-label={`Photo slideshow for ${property.address1}`}>
      <div className="slideshow-bar">
        <strong>{property.address1}</strong>
        <span className="small">{index + 1} of {photos.length}</span>
        <div className="row">
          <button className="btn small" onClick={() => setPlaying((p) => !p)}
            aria-label={playing ? 'Pause slideshow' : 'Play slideshow'}>{playing ? '❚❚ Pause' : '▶ Play'}</button>
          <button className="btn small" onClick={onClose} aria-label="Close slideshow">✕ Close</button>
        </div>
      </div>
      <div className="slideshow-stage">
        <button className="slideshow-nav prev" onClick={() => go(-1)} aria-label="Previous photo">‹</button>
        {url
          ? <img src={url} alt={current.caption || `Photo ${index + 1} of ${property.address1}`} />
          : <p className="muted">Loading photo…</p>}
        <button className="slideshow-nav next" onClick={() => go(1)} aria-label="Next photo">›</button>
      </div>
      <div className="slideshow-caption">
        <div>{current.caption || <span className="muted">No caption</span>}</div>
        <div className="row small">
          <EvidenceBadge status={current.evidenceStatus} />
          {current.sourceName && <span className="muted">{current.sourceName}</span>}
          {current.observedAt && <span className="muted">observed {formatDateTime(current.observedAt)}</span>}
          <span className="muted">{current.width}×{current.height} · {formatBytes(current.byteSize)}</span>
        </div>
      </div>
    </div>
  );
}

function PhotoDetailsModal({ photo, operatorId, onClose }: {
  photo: PropertyPhoto; operatorId: string; onClose: () => void;
}) {
  const [draft, setDraft] = useState(photo);
  const [url] = useBlobUrls([draft.thumbnail]);
  return (
    <Modal title="Photo details" onClose={onClose}>
      {url && <img src={url} alt={draft.caption || 'Selected photo'} className="photo-preview" />}
      <Field label="Caption">
        <input value={draft.caption} placeholder="e.g. Front elevation, roof visible"
          onChange={(e) => setDraft({ ...draft, caption: e.target.value })} />
      </Field>
      <p className="small muted">
        Original file: {draft.originalFileName || 'unknown'} ({formatBytes(draft.originalByteSize)}),
        stored at {draft.width}×{draft.height} ({formatBytes(draft.byteSize)}).
      </p>
      <ProvenanceEditor idPrefix="photo" prov={draft} onChange={(p) => setDraft({ ...draft, ...p })} />
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn primary" onClick={async () => {
          await repos.propertyPhotos.put({ ...draft, updatedAt: new Date().toISOString(), updatedBy: operatorId });
          onClose();
        }}>Save photo details</button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}
