import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-5xl font-semibold text-slate-300">404</p>
      <p className="text-slate-700">ไม่พบหน้าที่ต้องการ · Page not found</p>
      <Link href="/" className="text-brand-700 hover:underline">
        กลับหน้าหลัก · Back to dashboard
      </Link>
    </main>
  );
}
