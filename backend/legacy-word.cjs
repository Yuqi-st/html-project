const WordExtractor = require('word-extractor');

async function extract() {
  const document = await new WordExtractor().extract(process.argv[2]);
  const body = document.getBody({ filterUnicode: false });
  if (!body.trim()) throw new Error('Empty Word document');
  process.stdout.write(body);
}

extract().catch(() => {
  process.stderr.write('Cannot extract the legacy Word document.\n');
  process.exitCode = 1;
});
