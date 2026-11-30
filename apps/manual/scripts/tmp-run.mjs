export default async ({ send, evalJs, sleep, shot, origin }) => {
  await send("Page.navigate", { url: `${origin}/tools/` });
  await sleep(3000);
  await evalJs(`document.querySelector('button.exercise-run').click()`);
  await sleep(6000);
  console.log(await evalJs(`JSON.stringify({locked: document.querySelector('.playground__locked-note')?.innerText, lines: document.querySelector('#playground').shadowRoot?.innerHTML?.length, loading: document.querySelector('.playground__loading')?.hidden, run: document.querySelector('.playground__run')?.innerText, reset: document.querySelector('.exercise-card__reset')?.disabled})`));
  await shot("t86-open");
  // run as printed
  await evalJs(`document.querySelector('.playground__run').click()`);
  await sleep(4000);
  console.log(await evalJs(`document.querySelector('.playground__results')?.innerText`));
};
