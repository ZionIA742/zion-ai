import Image from "next/image";
import officialMark from "../../public/branding/zion-official-mark.png";

export default function ZionMark() {
  return (
    <Image
      src={officialMark}
      alt=""
      aria-hidden="true"
      unoptimized
      className="h-full w-full object-contain"
    />
  );
}
