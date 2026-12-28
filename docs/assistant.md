# Project assistant

Open **Project studio → Assistant** to ask about the saved project on this device. The assistant reads the working floor plans, field notes, estimate, original layouts and saved visits.

| Ask                                            | Follow up                           |
| ---------------------------------------------- | ----------------------------------- |
| What is the total floor area?                  | In square feet?                     |
| Compare the kitchen and living room.           | How much larger in percent?         |
| What is the floor area of the upper floor?     | How many boxes at 1.2 m² per box?   |
| How much paintable wall area is in the studio? | What if I pay 25 per m²?            |
| Show open field notes.                         | Show notes about cracked tile.      |
| What changed since the last site visit?        | What changed on the upper floor?    |
| What is the estimate total?                    | What is the estimate for this room? |

Use the room or floor name to narrow the answer. When a name is shared, choose one of the matching places. Wall lengths follow the plan’s numbered room outline. Room dimensions use the plan-aligned bounds. The estimated wall takeoff uses Sitefold’s standard opening heights.

The estimate total uses the saved rates, waste, packaging and tax. A room or floor subtotal includes the lines explicitly assigned to that room or floor. Shared project lines stay in the project total. The saved-layout comparison reprices one floor at a time with the current project rates.

## Review a change

Try “Set ceiling height to 2.8 m”, “Use walnut flooring in Kitchen”, “Add a note to Kitchen: Verify the window width” or “Add a flooring estimate line for Kitchen at 32 per m² with 5% waste”. Review the affected room and values, then select **Apply change** or **Discard preview**. If the project changes while a preview is open, ask again to generate a current preview. The Design tool has additional plan options.

## Offline operation

Portable HTML, the browser app and the iPhone and iPad app all include the same local project tools. They handle common building questions and follow-ups directly. On an eligible device running iOS or iPadOS 26 with Apple Intelligence available, the app can also interpret unfamiliar wording using Apple’s on-device Foundation Models framework. Select **Use Apple Intelligence for interpretation** to control that aid. [Apple SystemLanguageModel documentation](https://developer.apple.com/documentation/foundationmodels/systemlanguagemodel)

The model receives the current question, the previous intent and a limited list of candidate room and floor names. It returns a constrained read-only intent with place references. Sitefold validates those references and calculates the answer from the current project. All edit previews use the built-in project tools. [Apple guided generation documentation](https://developer.apple.com/documentation/foundationmodels/generable)

The conversation stays in memory during the app session. Use **Clear conversation** to erase it for the current project.
