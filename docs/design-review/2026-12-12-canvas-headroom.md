## Canvas headroom: preserve the existing interaction path

This is a build-only trim: no controls, wording, styles, focus ownership or asynchronous surfaces
change. The canvas still arrives in its existing two chunks. Menus, connection previews, node
selection, camera scheduling and export readiness keep their synchronous dependencies.

The app and React Flow do not call D3's DOM attribute/style/text transition methods. The build
removes only those six prototype registrations and imports. D3's general viewport interpolation,
zoom interpolation, custom tween, easing, duration, end notification and interruption remain.
The offline viewer build is unchanged, so the full plugin ZIP retains its headroom.

The main maintenance risk is a dependency update adding a new D3 transition consumer. The exact
entry adaptation rejects changed registrations; the production bundle test verifies removed helpers
and retained camera operations in both builds. Camera, connection, selection and export browser
coverage validates the user paths. No chrome-budget or output-contract changes are needed.
