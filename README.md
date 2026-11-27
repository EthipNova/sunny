# Sunny Burger — Restaurant Management System

A modern restaurant management application built with React, Vite, TypeScript, Tailwind CSS, and shadcn/ui components. Sunny Burger coordinates live order data across waiters, chefs, cashiers, and administrators in real time, backed by Supabase PostgreSQL with strict Row Level Security (RLS).

## 🚀 Features

- 🍔 **Waiter Interface**: Dine-in and Takeaway ordering, dining table occupancy management, active waiter attribution for shared tablet sessions, category browsing, and real-time status tracking.
- 👨‍🍳 **Kitchen Display (Chef)**: Live incoming tickets with interactive order status progression (Received → Accepted → Preparing → Ready → Served).
- 💳 **Cashier & Billing**: Order billing calculations, Telebirr and CBE Birr transaction verification, cash receipt processing, and payment status updates.
- 📊 **Admin Dashboard**: Revenue statistics, order volume charts, live staff overview, menu item management, and detailed reporting.
- ⚡ **Real-time State & Atomic Database RPCs**: Concurrency-safe order placement with single price snapshots and database-level audit logging.

## 🛠️ Getting Started

### 1. Prerequisites

- **Node.js**: v18 or later (Node 20+ recommended)
- **Package Manager**: `npm` (or `bun`)

### 2. Environment Configuration

Copy the example environment template and configure your Supabase project credentials:

```bash
cp .env.example .env
```

Edit `.env` with your project URL and anonymous public API key:

```env
VITE_SUPABASE_URL="https://your-project.supabase.co"
VITE_SUPABASE_ANON_KEY="your-anon-public-key-here"
```

### 3. Install Dependencies

```bash
npm install
```

### 4. Start Development Server

```bash
npm run dev
```

Visit `http://localhost:5173` in your browser.

### 5. Running Tests

```bash
# Run core test suites
npm test

# Run auth & RLS security tests
npm run test:auth

# Run waiter workflow tests
npm run test:waiter
```

### 6. Build for Production

```bash
# Type check and build bundle
npm run build

# Preview production build locally
npm run preview
```

## 📁 Project Structure

```
├── public/              # Static assets and menu imagery
├── scripts/             # Administrative and DB utility scripts
├── src/
│   ├── assets/          # Icons and branding
│   ├── components/      # Shared components and shell layouts
│   │   └── ui/          # shadcn/ui components
│   ├── data/            # Seed data and demo staff profiles
│   ├── hooks/           # Custom React hooks
│   ├── lib/             # Utility functions
│   ├── pages/           # Role-based views (Waiter, Chef, Cashier, Admin)
│   ├── services/        # Supabase service layer and database RPCs
│   ├── store/           # Application state and authentication store
│   ├── types/           # Database and application TypeScript interfaces
│   ├── App.tsx          # Role-based router and root component
│   ├── index.css        # Global Tailwind CSS definitions
│   └── main.tsx         # Application entry point
├── supabase/
│   └── migrations/      # PostgreSQL migrations and RLS policies
├── tests/               # Automated test suites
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
- **Database**: Supabase (PostgreSQL with RLS & PL/pgSQL RPCs)
