// Agrega ícono y datos del editor (versión, descripción, copyright) al .exe de Windows.
const fs = require('fs');
const path = require('path');
const ResEdit = require('resedit');

const exePath = process.argv[2];
const pkg = require('../package.json');
const ver = pkg.version.split('.').map(Number).concat(0).slice(0, 4);

const exe = ResEdit.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
const res = ResEdit.NtExecutableResource.from(exe);

const ico = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(__dirname, '..', 'build', 'icon.ico')));
const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
const groupId = groups.length ? groups[0].id : 1;
ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, groupId, 1033, ico.icons.map((i) => i.data));

const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0] || ResEdit.Resource.VersionInfo.createEmpty();
vi.setFileVersion(...ver, 1033);
vi.setProductVersion(...ver, 1033);
vi.setStringValues({ lang: 1033, codepage: 1200 }, {
  CompanyName: pkg.author,
  FileDescription: 'OPL Transfer - gestor de juegos PS2 para OPL',
  ProductName: 'OPL Transfer',
  LegalCopyright: pkg.build.copyright,
  OriginalFilename: 'OPL Transfer.exe',
  InternalName: 'OPL Transfer',
  FileVersion: pkg.version,
  ProductVersion: pkg.version,
});
vi.outputToResourceEntries(res.entries);
res.outputResource(exe);
fs.writeFileSync(exePath, Buffer.from(exe.generate()));
console.log('exe actualizado:', exePath);
