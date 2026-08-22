const fs = require('fs');
const path = require('path');

// 1x1 base64 transparent PNG with subtle indigo dot as default icon fallback
const png1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkWPjfDwAEeQHzGfaNvwAAAABJRU5ErkJggg==', 'base64');

const iconsDir = path.join(__dirname, 'icons');
if (!fs.existsSync(iconsDir)) {
  fs.mkdirSync(iconsDir, { recursive: true });
}

[16, 48, 128].forEach(size => {
  const filePath = path.join(iconsDir, `icon${size}.png`);
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, png1x1);
  }
});
console.log('Icon files generated successfully.');
