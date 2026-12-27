export const finishes = {
  oak: { name: 'Oak', color: '#ecd8b9', line: '#9e7246', style: 'timber' },
  ash: { name: 'Ash', color: '#f0e7d8', line: '#ad9370', style: 'timber' },
  walnut: { name: 'Walnut', color: '#cda78d', line: '#815236', style: 'timber' },
  stone: { name: 'Stone', color: '#e4e6e1', line: '#90998e', style: 'tile' },
  slate: { name: 'Slate', color: '#b8ccd1', line: '#567581', style: 'tile' },
  linen: { name: 'Linen', color: '#e4dfd8', line: '#aa9d92', style: 'carpet' },
}
export const roomFinish = (r) =>
  r.finish || (['bathroom', 'kitchen', 'laundry', 'balcony'].includes(r.kind) ? 'stone' : 'oak')
