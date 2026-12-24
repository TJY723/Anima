export type CardSeen = { name: string; about: string; greeting: string; creator: string; lore: number; lore_left_out: number;
  examples: boolean; prompt: boolean; scripts: boolean; picture: boolean };

/* What comes along with a card, and what stays behind. Said before anything is created. */
export function cardWords(c: CardSeen): { comes: string[]; stays: string[] } {
  return {
    comes: ["设定和性格", ...(c.greeting ? ["开场白"] : []), ...(c.examples ? ["示例对话"] : []), ...(c.prompt ? ["作者写的提示"] : []), ...(c.picture ? ["头像和立绘"] : [])],
    stays: [...(c.scripts ? ["卡里的脚本和正则不会运行"] : []), ...(c.lore_left_out ? [`世界书太长，还有 ${c.lore_left_out} 条没有带上`] : [])],
  };
}

export const mayBeCard = (name: string) => /\.(png|json)$/i.test(name);
