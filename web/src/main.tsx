import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "./index.css"
import { TripApp } from "./TripApp"
import { TRIPS } from "@/lib/trips"

function Home() {
  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col justify-center px-4">
      <h1 className="text-xl font-semibold tracking-tight">Vacations</h1>
      <ul className="mt-6 divide-y border-y">
        {TRIPS.map((t) => (
          <li key={t.id}>
            <a href={t.path} className="block py-3 text-sm font-medium hover:text-brand">{t.name} {t.first.slice(0, 4)}</a>
          </li>
        ))}
      </ul>
    </main>
  )
}

const trip = TRIPS.find((t) => t.id === document.body.dataset.trip)
createRoot(document.getElementById("root")!).render(<StrictMode>{trip ? <TripApp trip={trip} /> : <Home />}</StrictMode>)
