import { captureChatSubmission } from '../motion/chatOwner';
import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import { useEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type DragEvent } from 'react';
import { assetMediaUrl } from '../../../shared/asset-library';
import { FieldInput, FieldTextarea } from '../components/ui/FormField';
import type { useToast } from '../hooks/useToast';
import { useI18n } from '../i18n/I18n';
import { getPrivateStorageEpoch, isCurrentPrivateStorageEpoch, subscribePrivateStorageInvalidation } from '../motion/swrCache';
import { uploadLibraryAsset } from '../motion/assetClient';
import { uploadLibraryBatch } from '../motion/libraryUploadBatch';
import { useCapturePoolUpload } from './poolUploadScope';
import { MAX_PRODUCT_IMAGES, type StudioProduct, type StudioProductImage } from './productLibrary';
import { currentStudioProducts, refreshStudioProducts, saveStudioProduct, subscribeStudioProducts } from './productStore';
import { RiAddLine, RiArrowLeftLine, RiBox3Line, RiCloseLine, RiUpload2Line } from 'open-design-ui/icons';

type Draft = { key: string; name: string; url: string; description: string; images: StudioProductImage[] };
const newDraft = (): Draft => ({ key: crypto.randomUUID(), name: '', url: '', description: '', images: [] });

const imageUrl = (image: StudioProductImage) => assetMediaUrl(image.assetId, image.versionId);

type StudioProductPickerProps = {
  selected: StudioProduct | null;
  onSelect(product: StudioProduct): void;
  toast: Pick<ReturnType<typeof useToast>, 'showToast'>;
};

/**
 * Product studios start from a product. Like Higgsfield's product picker: a dialog of
 * product cards led by "Add product"; a product added once stays in My products.
 */
export function StudioProductPicker(props: StudioProductPickerProps) {
  // Activity disconnects effects during verification. Check the snapshot again when it returns.
  const epoch = useSyncExternalStore(subscribePrivateStorageInvalidation, getPrivateStorageEpoch);
  return <ProductPicker key={epoch} {...props} />;
}

function ProductPicker({ selected, onSelect, toast }: StudioProductPickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [products, setProducts] = useState<StudioProduct[]>(currentStudioProducts);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const captureUpload = useCapturePoolUpload();
  const epoch = getPrivateStorageEpoch();
  useEffect(() => subscribeStudioProducts(() => setProducts(currentStudioProducts())), []);

  const openDialog = () => {
    setProducts(currentStudioProducts());
    setDraft(null);
    setOpen(true);
    const opened = getPrivateStorageEpoch();
    setLoading(true);
    refreshStudioProducts()
      .then(list => { if (isCurrentPrivateStorageEpoch(opened)) setProducts(list); })
      .catch((error: unknown) => console.warn('[products] Could not load My products', error))
      .finally(() => setLoading(false));
  };

  const addImages = async (files: File[]) => {
    const images = files.filter(file => file.type.startsWith('image/'));
    if (!images.length || !draft) return;
    const draftKey = draft.key;
    const room = MAX_PRODUCT_IMAGES - draft.images.length;
    if (images.length > room) toast.showToast(t('Up to {count} product photos', { count: MAX_PRODUCT_IMAGES }), 'error', 'feedback');
    setUploading(true);
    try {
      const added: StudioProductImage[] = [];
      const { current, signal } = captureUpload();
      if (!current()) return;
      const submission = captureChatSubmission();
      const complete = await uploadLibraryBatch(images.slice(0, Math.max(0, room)), current, {
        upload: file => uploadLibraryAsset(file, { submission, signal }),
        onUploaded: (asset, file) => added.push({ assetId: asset.id, versionId: asset.currentVersionId, name: asset.name || file.name }),
        onFailure: (_, file) => toast.showToast(t('Could not upload {name}', { name: file.name }), 'error', 'feedback'),
      });
      if (!complete || !current()) return;
      // Photos land only in the draft that started the upload, never in one opened after cancelling it.
      setDraft(current => current && current.key === draftKey ? { ...current, images: [...current.images, ...added].slice(0, MAX_PRODUCT_IMAGES) } : current);
    } finally {
      setUploading(false);
    }
  };

  const onFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    void addImages(files);
  };

  const onDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragging(false);
    void addImages(Array.from(event.dataTransfer.files));
  };

  const choose = (product: StudioProduct) => {
    if (!captureUpload().current()) return;
    setOpen(false);
    onSelect(product);
  };

  const save = async () => {
    if (!draft || saving || !isCurrentPrivateStorageEpoch(epoch) || !captureUpload().current()) return;
    if (!draft.images.length) { toast.showToast(t('Add at least one product photo'), 'error', 'feedback'); return; }
    if (!draft.name.trim()) { toast.showToast(t('Fill in {field} first', { field: t('Product name') }), 'error', 'feedback'); return; }
    const product: StudioProduct = {
      id: crypto.randomUUID(),
      name: draft.name.trim(),
      url: draft.url.trim(),
      description: draft.description.trim(),
      images: draft.images,
      createdAt: Date.now(),
    };
    setSaving(true);
    try {
      const list = await saveStudioProduct(product);
      if (!isCurrentPrivateStorageEpoch(epoch)) return;
      setProducts(list);
    } catch (error) {
      console.warn('[products] Could not save the product', error);
      toast.showToast(t('Could not save the product. Please try again.'), 'error', 'feedback');
      return;
    } finally {
      setSaving(false);
    }
    toast.showToast(t('Product saved to My products'), 'info', 'feedback');
    choose(product);
  };

  const cover = draft?.images[0];

  return (
    <>
      {selected ? (
        <div className="om-studio-product-selected" data-product-state="selected">
          <span className="om-studio-product-cover" aria-hidden="true">
            {selected.images[0] ? <img src={imageUrl(selected.images[0])} alt="" /> : <RiBox3Line size={20} />}
          </span>
          <span className="om-studio-product-copy">
            <small>{t('Product')}</small>
            <strong>{selected.name}</strong>
            <span>{selected.url || t('{count} photos', { count: selected.images.length })}</span>
          </span>
          <Button variant="secondary" size="xs" onClick={openDialog}>{t('Change')}</Button>
        </div>
      ) : (
        <Button variant="plain" className="om-studio-product-entry" data-product-state="empty" onClick={openDialog}>
          <span className="om-studio-product-entry-icon" aria-hidden="true"><RiAddLine size={18} /></span>
          <span className="om-studio-product-copy">
            <strong>{t('Add a product')}</strong>
            <span>{t('Start with your product: upload its photos once and reuse them.')}</span>
          </span>
        </Button>
      )}

      <Modal
        open={open}
        onOpenChange={setOpen}
        size="lg"
        className="translate-none om-dialog om-studio-product-dialog"
        title={draft ? t('Add a product') : t('My products')}
        labels={{ close: t('Close') }}
        footer={null}
      >
        <div
          data-product-dialog={draft ? 'add' : 'list'}
          className="contents"
          onKeyDown={event => { if (event.key !== 'Escape') event.stopPropagation(); }}
        >
          {draft ? (
            <div className="om-studio-product-form">
              <div className="flex items-center">
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label={t('Back')}
                  icon={<RiArrowLeftLine size={16} />}
                  onClick={() => setDraft(null)}
                >
                  {t('Back')}
                </Button>
              </div>
              <div className="om-studio-product-media">
                <Button
                  variant="plain"
                  className="om-studio-product-drop"
                  data-dragging={dragging ? 'true' : undefined}
                  data-has-image={cover ? 'true' : undefined}
                  disabled={uploading}
                  onClick={() => fileInput.current?.click()}
                  onDragOver={event => { event.preventDefault(); setDragging(true); }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={onDrop}
                >
                  {cover ? <img src={imageUrl(cover)} alt="" /> : (
                    <span className="om-studio-product-drop-empty">
                      <RiUpload2Line size={24} />
                      <strong>{uploading ? t('Uploading…') : t('Upload product photos')}</strong>
                      <span>{t('Drag photos here · up to {count}', { count: MAX_PRODUCT_IMAGES })}</span>
                    </span>
                  )}
                </Button>
                {draft.images.length > 0 && (
                  <div className="om-studio-product-strip">
                    {draft.images.map(image => (
                      <span key={image.assetId} className="om-studio-product-strip-item">
                        <img src={imageUrl(image)} alt="" />
                        <Button variant="secondary" size="xs" className="om-studio-product-strip-remove size-ctl-sm"
                          aria-label={t('Remove {name}', { name: image.name })} icon={<RiCloseLine size={12} />}
                          onClick={() => setDraft({ ...draft, images: draft.images.filter(item => item.assetId !== image.assetId) })} />
                      </span>
                    ))}
                    {draft.images.length < MAX_PRODUCT_IMAGES && (
                      <Button variant="plain" className="om-studio-product-strip-add" aria-label={t('Upload product photos')}
                        disabled={uploading} onClick={() => fileInput.current?.click()}>
                        <RiAddLine size={16} />
                      </Button>
                    )}
                  </div>
                )}
                <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={onFiles} />
              </div>
              <div className="om-studio-product-fields">
                <label>
                  <span>{t('Product name')}</span>
                  <FieldInput maxLength={120} placeholder={t('Holiday Weekender Tote')} value={draft.name}
                    onChange={event => setDraft({ ...draft, name: event.target.value })} />
                </label>
                <label>
                  <span>{t('Product link (optional)')}</span>
                  <FieldInput type="url" maxLength={500} placeholder="https://" value={draft.url}
                    onChange={event => setDraft({ ...draft, url: event.target.value })} />
                </label>
                <label>
                  <span>{t('Product details (optional)')}</span>
                  <FieldTextarea rows={4} maxLength={1200} placeholder={t('Materials, standout features and why shoppers buy it')}
                    value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} />
                </label>
                <div className="om-studio-product-actions">
                  <Button variant="ghost" size="xs" onClick={() => setDraft(null)}>{t('Cancel')}</Button>
                  <Button variant="primary" size="xs" disabled={uploading || saving} onClick={() => { void save(); }}>{t('Save product')}</Button>
                </div>
              </div>
            </div>
          ) : (
            <div className="om-studio-product-grid">
              <Button variant="plain" className="om-studio-product-card om-studio-product-card-add" data-product-add onClick={() => setDraft(newDraft())}>
                <span className="om-studio-product-card-art"><span className="om-studio-product-entry-icon"><RiAddLine size={18} /></span></span>
                <strong>{t('Add a product')}</strong>
              </Button>
              {products.map(product => (
                <Button key={product.id} variant="plain" className="om-studio-product-card" data-product-item={product.id}
                  aria-pressed={selected?.id === product.id} onClick={() => choose(product)}>
                  <span className="om-studio-product-card-art">
                    {product.images[0] ? <img src={imageUrl(product.images[0])} alt="" loading="lazy" /> : <RiBox3Line size={20} />}
                  </span>
                  <strong>{product.name}</strong>
                </Button>
              ))}
              {!products.length && !loading && (
                <div className="om-studio-product-empty">
                  <RiBox3Line size={22} />
                  <strong>{t('No products yet')}</strong>
                  <span>{t('Products you add appear here and work in every product studio.')}</span>
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
