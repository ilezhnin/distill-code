// Both set pieces have two forms. A strip that is too narrow for the whole one shows
// less of it instead of a picture that nobody can read.
import type { ComponentProps, ReactNode } from "react";
import { MarginPiece } from "../../kit";

/** Px of free strip that each form needs. theme.css knows both numbers. */
const ROOM = { whole: 236, tight: 84 };

interface SetPieceProps<Form>
  extends Pick<
    ComponentProps<typeof MarginPiece>,
    "side" | "anchor" | "height"
  > {
  readonly whole: Form;
  readonly tight: Form;
  readonly children: (form: Form) => ReactNode;
}

export function SetPiece<Form extends { readonly width: number }>({
  whole,
  tight,
  children,
  ...place
}: SetPieceProps<Form>) {
  const piece = (form: Form, room: number) => (
    <MarginPiece {...place} width={form.width} least={room / form.width}>
      {children(form)}
    </MarginPiece>
  );
  return (
    <>
      {piece(whole, ROOM.whole)}
      <span className="programmers-tight">{piece(tight, ROOM.tight)}</span>
    </>
  );
}
