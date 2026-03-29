
public class Arithmatic {
    public static void main(String[] args) {
        int[] nums = {1, 2, 3, 4, 5};
        int num = 1;
        boolean found = false;
        for (int n : nums) {
            if (n == num) {
                found = true;
                break;
            }
        }
        if (found) {
            System.out.println("true");
        } else {
            System.out.println("false");
        }
        
    
    }

}
