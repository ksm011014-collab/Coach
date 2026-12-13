export interface User { id: string; name: string; username: string; email?: string; role: string; center_name?: string }
export interface Profile { id: string; name: string; phone?: string; birthdate?: string; gender?: string; height_cm?: number; weight_kg?: number; stance?: string; injury_note?: string; reach_cm?: number; training_level?: number }
export interface Me { user: User; profile: Profile }
export interface Product { id: string; name: string; price: number; days: number; count: number; kind: string; active?: boolean }
export interface Pass { id: string; member_id: string; product_id: string; start_on: string; end_on: string; remaining: number | null; status: string }
export interface Visit { id: string; member_id: string; visited_on: string; status: string }
export interface Payment { id: string; member_id: string; product_id: string; paid_on: string | null; amount: number; status: string; method: string; adjustments?: { action: string; amount: number; reason: string }[] }
export interface Operations { referenceDate: string; products: Product[]; passes: Pass[]; attendance: Visit[]; payments: Payment[]; center?: { address?: string; phone?: string; weekday_hours?: string; weekend_hours?: string } }
export interface Workout { id: string; user_id: string; started_at: number; ended_at: number | null }
export type Tab = 'home' | 'attendance' | 'workouts' | 'membership' | 'profile';
