# Stirrup mobile and Flatpak releases

Prepare the release on the public `downloads/stable` branch. Set the Flatpak version in `apps/desktop/package.json` and the phone version in `apps/mobile/app.json`. The build service increments each platform’s native build number.

Publish a stable GitHub release with a tag of `downloads-v<Flatpak version>` at the branch tip. Keep the standard desktop release marked latest. For example, after pushing the reviewed tag, run `gh release create "$tag" --verify-tag --latest=false --title "$tag" --notes-file release-notes.md`. The tag prefix keeps this release independent of hosted server images and Windows and Mac installers.

Each platform builds independently. Android installs the published APK and then the candidate in the same emulator before attaching the candidate. The iOS workflow submits to TestFlight. If a previous active build serves external testers, the workflow uses its existing groups, supplies the release notes, and submits the new build for beta review. Its summary distinguishes acceptance for review from availability to testers. The Downloads publisher mirrors the APK and imports the Linux bundle into the existing signed Flatpak repository. TestFlight users and Flatpak installations follow their normal update preferences.

If the same Linux version already shipped through the signed Flatpak repository, attach that exact published bundle to the GitHub draft before publishing. The workflow preserves it and runs the mobile release jobs.
