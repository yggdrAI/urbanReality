#!/bin/bash

# Urban Intelligence Backend — Quick Start Script
# Run this script to set up and start all backend services

set -e

echo "========================================="
echo "🚀 Urban Intelligence Backend Setup"
echo "========================================="

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Function to print colored output
print_step() {
  echo -e "${BLUE}→${NC} $1"
}

print_success() {
  echo -e "${GREEN}✓${NC} $1"
}

print_error() {
  echo -e "${RED}✗${NC} $1"
}

print_warning() {
  echo -e "${YELLOW}⚠${NC} $1"
}

# Step 1: Check Prerequisites
print_step "Checking prerequisites..."

command -v node &> /dev/null || { print_error "Node.js not found. Install from https://nodejs.org/"; exit 1; }
command -v python &> /dev/null || { print_error "Python not found. Install Python 3.9+"; exit 1; }
command -v psql &> /dev/null || { print_error "PostgreSQL not found"; exit 1; }
command -v redis-cli &> /dev/null || { print_error "Redis not found"; exit 1; }

print_success "All prerequisites installed"

# Step 2: Check Environment File
print_step "Setting up environment..."

if [ ! -f "backend/.env" ]; then
  if [ -f "backend/.env.example" ]; then
    cp backend/.env.example backend/.env
    print_warning "Created .env from example. Edit it with your API keys!"
    read -p "Press Enter to continue..."
  else
    print_error ".env file not found. Create from .env.example"
    exit 1
  fi
fi

print_success "Environment file configured"

# Step 3: Start PostgreSQL
print_step "Starting PostgreSQL..."

if brew services list 2>/dev/null | grep -q "postgresql"; then
  brew services restart postgresql@14
else
  print_warning "PostgreSQL service not found. Starting manually..."
  postgres -D /usr/local/var/postgres &
fi

sleep 2
psql -U postgres -c "SELECT 1" > /dev/null 2>&1 && print_success "PostgreSQL is running" || print_error "PostgreSQL failed to start"

# Step 4: Create Database
print_step "Setting up database..."

if ! psql -U postgres -lqt | cut -d \| -f 1 | grep -qw urban_intelligence; then
  createdb -U postgres urban_intelligence
  psql -U postgres -d urban_intelligence -f backend/db/schema.sql
  print_success "Database created with schema"
else
  print_warning "Database already exists"
fi

# Step 5: Start Redis
print_step "Starting Redis..."

if brew services list 2>/dev/null | grep -q "redis"; then
  brew services restart redis
else
  redis-server &
fi

sleep 1
redis-cli ping > /dev/null 2>&1 && print_success "Redis is running" || print_error "Redis failed to start"

# Step 6: Install Node Dependencies
print_step "Installing Node.js dependencies..."

cd backend
npm install > /dev/null 2>&1
print_success "Node dependencies installed"

# Step 7: Install Python Dependencies
print_step "Installing Python dependencies..."

cd ../ai-engine
if [ ! -d "venv" ]; then
  python -m venv venv
  source venv/bin/activate
  pip install -q -r requirements.txt
  print_success "Python environment created"
else
  source venv/bin/activate
  pip install -q -r requirements.txt
  print_success "Python dependencies updated"
fi

cd ../..

# Step 8: Summary and Instructions
echo ""
echo "========================================="
echo "✅ Setup Complete!"
echo "========================================="
echo ""
echo "Next steps:"
echo ""
echo -e "${BLUE}Terminal 1: Start Python AI Engine${NC}"
echo "  cd backend/ai-engine"
echo "  source venv/bin/activate"
echo "  python main.py"
echo ""
echo -e "${BLUE}Terminal 2: Start Node Backend${NC}"
echo "  cd backend"
echo "  npm run dev"
echo ""
echo -e "${BLUE}Terminal 3: Start Frontend${NC}"
echo "  npm run dev"
echo ""
echo "Services will be available at:"
echo "  • Frontend: http://localhost:5173"
echo "  • API: http://localhost:5000"
echo "  • AI Engine: http://localhost:8000"
echo "  • Database: localhost:5432"
echo "  • Redis: localhost:6379"
echo ""
echo "Test the API:"
echo "  curl 'http://localhost:5000/api/city?lat=28.7041&lng=77.1025'"
echo ""
echo "Documentation:"
echo "  • Backend Setup: backend/BACKEND_SETUP.md"
echo "  • Complete Guide: BACKEND_COMPLETE.md"
echo ""
