# Sunny Burger — Restaurant Management System

A modern restaurant management application built with React, Vite, TypeScript, Tailwind CSS, and shadcn/ui components. Sunny Burger coordinates live order data across waiters, chefs, cashiers, and administrators in real time.

## 🚀 Features

- 🍔 **Waiter Interface**: Table-based ordering, menu browsing by category, real-time item quantity selection, and order status tracking.
- 👨‍🍳 **Kitchen Display (Chef)**: Live incoming tickets with interactive order status progression (Received → Accepted → Preparing → Ready → Served).
- 💳 **Cashier & Billing**: Order billing calculations, Telebirr and CBE Birr transaction verification, cash receipt processing, and payment status updates.
- 📊 **Admin Dashboard**: Revenue statistics, order volume charts, live staff overview, menu item management, and detailed reporting.
- ⚡ **Real-time State**: Responsive in-memory and local storage synchronisation with simulated multi-role interactions.

## 🛠️ Getting Started

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Start development server**

   ```bash
   npm run dev
   ```

3. **Type check**

   ```bash
   npm run typecheck
   ```

4. **Lint source code**

   ```bash
   npm run lint
   ```

5. **Build for production**

   ```bash
   npm run build
   ```

6. **Preview production build**

   ```bash
   npm run preview
   ```

## 📁 Project Structure

```
├── public/              # Static assets and menu imagery
├── src/
│   ├── assets/          # Icons and branding
│   ├── components/      # Shared components and shell layouts
│   │   └── ui/          # shadcn/ui components
│   ├── data/            # Seed data and menu definitions
│   ├── hooks/           # Custom hooks (e.g., useMobile)
│   ├── lib/             # Utility functions
│   ├── pages/           # Role-based views (Waiter, Chef, Cashier, Admin)
│   ├── store/           # Application state and authentication store
│   ├── types.ts         # TypeScript data contracts and role interfaces
│   ├── App.tsx          # Role-based router and root component
│   ├── index.css        # Global Tailwind CSS definitions
│   └── main.tsx         # Application entry point
├── package.json
├── tsconfig.json
└── vite.config.ts
```

## 👥 Default Demo Credentials

- **Admin**: `admin` / `sunny123`
- **Waiter**: `waiter1` / `sunny123`
- **Chef**: `chef1` / `sunny123`
- **Cashier**: `cashier1` / `sunny123`

## 🎨 Technology Stack

- **Framework**: React 19 + TypeScript
- **Bundler**: Vite
- **Styling**: Tailwind CSS v4
- **UI Components**: shadcn/ui + Radix UI primitives
- **Icons**: Phosphor Icons & Lucide React
- **Animations**: Framer Motion
