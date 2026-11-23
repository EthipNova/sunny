import { useState } from "react";
import { StoreProvider, useStore } from "./store/store";
import Login from "./components/Login";
import Shell from "./components/Shell";
import Waiter from "./pages/Waiter";
import WaiterForm from "./pages/WaiterForm";
import Chef from "./pages/Chef";
import Cashier from "./pages/Cashier";
import CashierPayment from "./pages/CashierPayment";
import Admin from "./pages/Admin";
import { Toaster } from "sonner";
import type { Order } from "./types";

function AppContent() {
  const { session } = useStore();

  if (!session) return <Login />;

  if (session.role === "admin") return <Admin />;
  if (session.role === "chef") return <ChefPage />;
  if (session.role === "waiter") return <WaiterPage />;
  if (session.role === "cashier") return <CashierPage />;

  return <Login />;
}

function WaiterPage() {
  const [view, setView] = useState<"dashboard" | "newOrder">("dashboard");
  const nav = [
    { label: "Dashboard", active: view === "dashboard", onClick: () => setView("dashboard") },
    { label: "New Order", active: view === "newOrder", onClick: () => setView("newOrder") },
  ];

  return (
    <Shell nav={nav}>
      {view === "dashboard" ? (
        <Waiter onNewOrder={() => setView("newOrder")} />
      ) : (
        <WaiterForm onBack={() => setView("dashboard")} />
      )}
    </Shell>
  );
}

function ChefPage() {
  const nav = [{ label: "Kitchen Display", active: true, onClick: () => {} }];
  return (
    <Shell nav={nav}>
      <Chef />
    </Shell>
  );
}

function CashierPage() {
  const [view, setView] = useState<"dashboard" | "payment">("dashboard");
  const [payOrder, setPayOrder] = useState<Order | null>(null);
  const nav = [{ label: "Dashboard", active: view === "dashboard", onClick: () => setView("dashboard") }];

  const handlePay = (order: Order) => {
    setPayOrder(order);
    setView("payment");
  };

  return (
    <Shell nav={nav}>
      {view === "dashboard" ? (
        <Cashier onPay={handlePay} />
      ) : payOrder ? (
        <CashierPayment order={payOrder} onBack={() => setView("dashboard")} />
      ) : null}
    </Shell>
  );
}

function App() {
  return (
    <StoreProvider>
      <AppContent />
      <Toaster richColors position="bottom-right" closeButton />
    </StoreProvider>
  );
}

export default App;
