// Boots the app, looks at the home screen, the example video and the shared views.
export default async ({ page, shot, app }) => {
  for (let i = 0; i < 60 && (await app.state()).storage.mode === "loading"; i++) await page.waitForTimeout(250);
  await shot("01-home-empty");
  await app.example("idea");
  await shot("02-idea");
  await app.view("ledger");
  await shot("03-credits");
  await page.click('button[aria-label="Settings and connections"]');
  await page.waitForTimeout(200);
  await shot("04-settings");
  await page.keyboard.press("Escape");
  await app.view("home");
  await shot("05-home-with-video");
};
