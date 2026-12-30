import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";

/* One question before something that is hard to take back. Leaving it any other way means no. */
type Question = { title: string; note?: string; yes: string; danger?: boolean };
type Open = Question & { answer: (yes: boolean) => void };
let show: ((open: Open) => void) | undefined;

export const ask = (question: Question) => new Promise<boolean>(answer => {
  if (show) show({ ...question, answer }); else answer(false);
});

export function AskHost() {
  const [open, set] = useState<Open>();
  // The words stay while the dialog fades out.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    show = next => { set(before => { before?.answer(false); return next; }); setShown(true); };
    return () => { show = undefined; };
  }, []);
  const end = (yes: boolean) => { open?.answer(yes); setShown(false); };
  return <Dialog open={shown} onOpenChange={next => { if (!next) end(false); }}>
    {open && <DialogContent role="alertdialog" showCloseButton={false} className="ask sm:max-w-[400px]"
      {...(open.note ? {} : { "aria-describedby": undefined })}>
      <DialogTitle>{open.title}</DialogTitle>
      {open.note && <DialogDescription>{open.note}</DialogDescription>}
      <DialogFooter>
        <Button variant="ghost" autoFocus onClick={() => end(false)}>取消</Button>
        <Button variant={open.danger ? "destructive" : "default"} onClick={() => end(true)}>{open.yes}</Button>
      </DialogFooter>
    </DialogContent>}
  </Dialog>;
}
