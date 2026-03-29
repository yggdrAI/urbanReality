import java.util.Scanner;

public class Weight {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);

        double weight;
        double newWeight;
        int choice;

        System.out.println("Weight Conversion Program");
        System.out.println("1.Convert lbs to kgs");
        System.out.println("2.Convert kgs to lbs");

        System.out.print("Enter your choice (1 or 2): ");
        choice = sc.nextInt();

        System.out.println(choice);

        if(choice == 1) {
            System.out.println("Enter the weight in lbs: ");
            weight = sc.nextDouble();
            newWeight = weight * 0.453;
            System.out.println("The weight in kgs is: " + newWeight);
        }
        else {
            System.out.println("Enter the weight in kgs: ");
            weight = sc.nextDouble();
            newWeight = weight * 2.204;
            System.out.println("The weight in lbs is: " + newWeight);
        }
    }

}
