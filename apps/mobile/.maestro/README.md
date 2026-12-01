# Phone app test flows (Maestro)

The Phase 4 gate's flows (roadmap: "Maestro flows green on Android and iOS"). They find
things by their visible English text and accessibility labels, as a person would.

**Not run yet:** they were written without a phone or emulator (none on the development
laptop). Run them on a development build and adjust any step that does not match the screen.

    # once: install Maestro (https://maestro.mobile.dev), start an emulator or plug in a phone
    maestro test .maestro/                      # every flow, on the demo data
    maestro test .maestro/04-offline-order.yaml # needs the API (EXPO_PUBLIC_API_URL) and Android

| Flow                   | What it proves                                                                                                             |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 01-sign-in-distributor | Language, sign-in with mobile and code, a new PIN, Home                                                                    |
| 02-place-order         | Catalogue, cart, review, place; the order number shows                                                                     |
| 03-sign-in-staff       | Staff sign-in with the demo password; the staff dashboard                                                                  |
| 04-offline-order       | With the API: an order placed in airplane mode is queued, "Not yet placed", and sent when the connection returns (DEC-068) |

Development codes: the sign-in code is 123456 (demo, and the API until an SMS provider is
chosen, Q-18); the PIN used here is 1234.
